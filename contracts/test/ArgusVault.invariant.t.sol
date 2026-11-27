// SPDX-License-Identifier: Apache-2.0
pragma solidity 0.8.28;

import {Test} from "forge-std/Test.sol";
import {ArgusVault} from "../src/ArgusVault.sol";
import {TestToken} from "./mocks/Tokens.sol";

/// The fuzzer calls these at random, from the treasury or from random strangers, in random order.
/// Ghost variables record what the rules allow, so the invariants can check nothing else happened.
contract VaultHandler is Test {
    ArgusVault public vault;
    TestToken public token;
    address public treasury;

    uint256 public ghostReleased; // total the treasury moved out with successful releases
    uint256 public ghostStrangerSuccesses; // admin calls by a non-owner that did NOT revert (must stay 0)
    uint256 public ghostBadRelease; // successful releases while paused or over the limit (must stay 0)
    address[] internal recipients;

    constructor(ArgusVault v, TestToken t, address tr) {
        vault = v;
        token = t;
        treasury = tr;
    }

    function recipientCount() external view returns (uint256) {
        return recipients.length;
    }

    function recipientAt(uint256 i) external view returns (address) {
        return recipients[i];
    }

    function _stranger(address a) internal view returns (address) {
        // address(0) has no key, so it can never send a real tx. With no pending owner,
        // pendingOwner() is address(0), so a pranked address(0) "accepts" ownership. A test artefact.
        if (a == treasury || a == address(0)) a = address(0xBEEF);
        return a;
    }

    // ---- treasury actions (the only legal path)

    function ownerSetPaused(bool p) external {
        vm.prank(treasury);
        vault.setPaused(p);
    }

    function ownerSetLimit(uint256 limit) external {
        limit = bound(limit, 0, 200 ether);
        vm.prank(treasury);
        vault.setPerReleaseLimit(limit);
    }

    function ownerRelease(address to, uint256 amount) external {
        if (to == address(0) || to == address(vault)) to = address(0xCAFE);
        amount = bound(amount, 0, 300 ether);
        bool paused = vault.paused();
        uint256 limit = vault.perReleaseLimit();
        vm.prank(treasury);
        try vault.release(token, to, amount) {
            ghostReleased += amount;
            recipients.push(to);
            if (paused || (limit != 0 && amount > limit)) ghostBadRelease++;
        } catch {}
    }

    // ---- strangers trying everything

    function strangerRelease(address who, address to, uint256 amount) external {
        who = _stranger(who);
        vm.prank(who);
        try vault.release(token, to, bound(amount, 0, 300 ether)) {
            ghostStrangerSuccesses++;
        } catch {}
    }

    function strangerAdmin(address who, uint8 which) external {
        who = _stranger(who);
        vm.startPrank(who);
        bool ok;
        if (which % 5 == 0) ok = _try(abi.encodeCall(vault.setPaused, (false)));
        else if (which % 5 == 1) ok = _try(abi.encodeCall(vault.setPerReleaseLimit, (0)));
        else if (which % 5 == 2) ok = _try(abi.encodeCall(vault.transferOwnership, (who)));
        else if (which % 5 == 3) ok = _try(abi.encodeCall(vault.acceptOwnership, ()));
        else ok = _try(abi.encodeCall(vault.renounceOwnership, ()));
        vm.stopPrank();
        if (ok) ghostStrangerSuccesses++;
    }

    function _try(bytes memory data) internal returns (bool ok) {
        (ok,) = address(vault).call(data);
    }
}

contract ArgusVaultInvariantTest is Test {
    address constant TREASURY = 0x7c9b9BFD12B42EaAe40f8fEEb4eC547e19Fd98cc;
    uint256 constant START = 1_000 ether;

    ArgusVault vault;
    TestToken token;
    VaultHandler handler;

    function setUp() public {
        vault = new ArgusVault(TREASURY);
        token = new TestToken();
        token.mint(address(vault), START);
        handler = new VaultHandler(vault, token, TREASURY);
        targetContract(address(handler));
    }

    /// Strangers can never change ownership: the owner stays the treasury.
    function invariant_OwnerIsAlwaysTreasury() public view {
        assertEq(vault.owner(), TREASURY);
    }

    /// No pending owner can be planted by a stranger (the handler's treasury never proposes one).
    function invariant_NoPendingOwner() public view {
        assertEq(vault.pendingOwner(), address(0));
    }

    /// No admin call by a non-owner ever succeeds.
    function invariant_StrangersNeverSucceed() public view {
        assertEq(handler.ghostStrangerSuccesses(), 0);
    }

    /// Tokens leave only through treasury releases: vault balance + released == start.
    function invariant_TokensOnlyLeaveByRelease() public view {
        assertEq(token.balanceOf(address(vault)) + handler.ghostReleased(), START);
    }

    /// Every successful release obeyed pause and the per-release limit.
    function invariant_ReleasesObeyPauseAndLimit() public view {
        assertEq(handler.ghostBadRelease(), 0);
    }

    /// Nothing is created: the vault plus all recipients never hold more than the start amount.
    function invariant_NoTokensCreated() public view {
        uint256 total = token.balanceOf(address(vault));
        uint256 n = handler.recipientCount();
        // recipients can repeat; count each address once
        address[] memory seen = new address[](n);
        uint256 k;
        for (uint256 i = 0; i < n; i++) {
            address r = handler.recipientAt(i);
            bool dup;
            for (uint256 j = 0; j < k; j++) {
                if (seen[j] == r) {
                    dup = true;
                    break;
                }
            }
            if (!dup) {
                seen[k++] = r;
                total += token.balanceOf(r);
            }
        }
        assertEq(total, START);
    }
}
