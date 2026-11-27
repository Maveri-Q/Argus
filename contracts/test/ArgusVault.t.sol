// SPDX-License-Identifier: Apache-2.0
pragma solidity 0.8.28;

import {Test} from "forge-std/Test.sol";
import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ArgusVault} from "../src/ArgusVault.sol";
import {TestToken, FalseToken, NoReturnToken} from "./mocks/Tokens.sol";

contract ArgusVaultTest is Test {
    // The real testnet treasury address, so the tests use the same owner as the deployed vault.
    address constant TREASURY = 0x7c9b9BFD12B42EaAe40f8fEEb4eC547e19Fd98cc;
    address constant ATTACKER = address(0xBAD);
    address constant BOB = address(0xB0B);

    ArgusVault vault;
    TestToken token;

    event Paused(bool paused);
    event LimitChanged(uint256 oldLimit, uint256 newLimit);
    event NoteChanged(string note);
    event Released(address indexed token, address indexed to, uint256 amount);

    function setUp() public {
        vault = new ArgusVault(TREASURY);
        token = new TestToken();
        token.mint(address(vault), 1_000 ether);
    }

    // ---------- ownership

    function test_OwnerIsTreasuryFromBlockOne() public view {
        assertEq(vault.owner(), TREASURY);
        assertEq(vault.pendingOwner(), address(0));
    }

    function test_DeployerHasNoPower() public {
        // The test contract deployed the vault, like the throwaway deployer on testnet.
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, address(this)));
        vault.setNote("deployer");
    }

    function test_ConstructorRejectsZeroOwner() public {
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableInvalidOwner.selector, address(0)));
        new ArgusVault(address(0));
    }

    function test_TwoStepTransfer() public {
        vm.prank(TREASURY);
        vault.transferOwnership(BOB);
        // Still the treasury until BOB accepts.
        assertEq(vault.owner(), TREASURY);
        assertEq(vault.pendingOwner(), BOB);

        vm.prank(ATTACKER);
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, ATTACKER));
        vault.acceptOwnership();

        vm.prank(BOB);
        vault.acceptOwnership();
        assertEq(vault.owner(), BOB);
        assertEq(vault.pendingOwner(), address(0));
    }

    function test_PendingTransferCanBeCancelled() public {
        vm.startPrank(TREASURY);
        vault.transferOwnership(BOB);
        vault.transferOwnership(address(0));
        vm.stopPrank();
        vm.prank(BOB);
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, BOB));
        vault.acceptOwnership();
        assertEq(vault.owner(), TREASURY);
    }

    /// Only an address nobody can sign for (address(0)) could ever "accept" with no pending owner.
    /// Documented so a reviewer sees we checked it: no real account can send from address(0).
    function test_ZeroAddressAcceptIsOnlyATestArtefact() public {
        assertEq(vault.pendingOwner(), address(0));
        vm.prank(address(0));
        vault.acceptOwnership();
        assertEq(vault.owner(), address(0));
    }

    /// Known risk, written down on purpose: OpenZeppelin's renounceOwnership is still there, so a
    /// 2-of-3 approval of it would lock the vault for good. Argus's risk engine must flag this call.
    function test_RenounceLocksVaultForever() public {
        vm.prank(TREASURY);
        vault.renounceOwnership();
        assertEq(vault.owner(), address(0));
        vm.prank(TREASURY);
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, TREASURY));
        vault.release(token, BOB, 1);
    }

    // ---------- every admin function is owner-only

    function testFuzz_NonOwnerIsRefusedEverywhere(address caller) public {
        vm.assume(caller != TREASURY);
        bytes memory err = abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, caller);
        vm.startPrank(caller);
        vm.expectRevert(err);
        vault.setPaused(true);
        vm.expectRevert(err);
        vault.setPerReleaseLimit(1);
        vm.expectRevert(err);
        vault.setNote("x");
        vm.expectRevert(err);
        vault.release(token, caller, 1);
        vm.expectRevert(err);
        vault.transferOwnership(caller);
        vm.expectRevert(err);
        vault.renounceOwnership();
        vm.stopPrank();
        assertEq(token.balanceOf(address(vault)), 1_000 ether);
    }

    // ---------- settings

    function test_SetPaused() public {
        vm.expectEmit(address(vault));
        emit Paused(true);
        vm.prank(TREASURY);
        vault.setPaused(true);
        assertTrue(vault.paused());
    }

    function test_SetLimitEmitsOldAndNew() public {
        vm.startPrank(TREASURY);
        vault.setPerReleaseLimit(5);
        vm.expectEmit(address(vault));
        emit LimitChanged(5, 9);
        vault.setPerReleaseLimit(9);
        vm.stopPrank();
        assertEq(vault.perReleaseLimit(), 9);
    }

    function test_SetNote() public {
        vm.expectEmit(address(vault));
        emit NoteChanged("hello");
        vm.prank(TREASURY);
        vault.setNote("hello");
        assertEq(vault.note(), "hello");
    }

    // ---------- release

    function test_Release() public {
        vm.expectEmit(address(vault));
        emit Released(address(token), BOB, 10 ether);
        vm.prank(TREASURY);
        vault.release(token, BOB, 10 ether);
        assertEq(token.balanceOf(BOB), 10 ether);
        assertEq(token.balanceOf(address(vault)), 990 ether);
    }

    function test_ReleaseBlockedWhilePaused() public {
        vm.startPrank(TREASURY);
        vault.setPaused(true);
        vm.expectRevert(ArgusVault.VaultPaused.selector);
        vault.release(token, BOB, 1);
        vault.setPaused(false);
        vault.release(token, BOB, 1);
        vm.stopPrank();
        assertEq(token.balanceOf(BOB), 1);
    }

    function test_ReleaseToZeroAddressRefused() public {
        vm.prank(TREASURY);
        vm.expectRevert(ArgusVault.ZeroAddress.selector);
        vault.release(token, address(0), 1);
    }

    function test_ReleaseMoreThanBalanceReverts() public {
        vm.prank(TREASURY);
        vm.expectRevert();
        vault.release(token, BOB, 1_000 ether + 1);
    }

    function test_FalseReturningTokenReverts() public {
        FalseToken f = new FalseToken();
        f.mint(address(vault), 100);
        vm.prank(TREASURY);
        vm.expectRevert(abi.encodeWithSelector(SafeERC20.SafeERC20FailedOperation.selector, address(f)));
        vault.release(IERC20(address(f)), BOB, 1);
    }

    function test_NoReturnTokenWorks() public {
        NoReturnToken t = new NoReturnToken();
        t.mint(address(vault), 100);
        vm.prank(TREASURY);
        vault.release(IERC20(address(t)), BOB, 40);
        assertEq(t.balanceOf(BOB), 40);
    }

    function testFuzz_LimitIsEnforced(uint256 limit, uint256 amount) public {
        limit = bound(limit, 1, 1_000 ether);
        amount = bound(amount, 0, 1_000 ether);
        vm.startPrank(TREASURY);
        vault.setPerReleaseLimit(limit);
        if (amount > limit) {
            vm.expectRevert(abi.encodeWithSelector(ArgusVault.OverLimit.selector, amount, limit));
            vault.release(token, BOB, amount);
            assertEq(token.balanceOf(BOB), 0);
        } else {
            vault.release(token, BOB, amount);
            assertEq(token.balanceOf(BOB), amount);
        }
        vm.stopPrank();
    }

    function testFuzz_ZeroLimitMeansNoLimit(uint256 amount) public {
        amount = bound(amount, 0, 1_000 ether);
        vm.prank(TREASURY);
        vault.release(token, BOB, amount);
        assertEq(token.balanceOf(BOB), amount);
    }
}
