// SPDX-License-Identifier: Apache-2.0
pragma solidity 0.8.28;

import {Ownable, Ownable2Step} from "@openzeppelin/contracts/access/Ownable2Step.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";

/// @title ArgusVault
/// @notice A small EVM treasury whose owner is an Argus post-quantum multisig.
/// @dev The owner is the multisig's 20-byte address. Only a k-of-n ML-DSA-87 approved
///      MsgCrossVMCall from that account can reach the onlyOwner functions, so this is
///      the Radiant/Bybit setup (a multisig owns the admin key) made quantum-safe.
///      Ownable2Step: a new owner must accept, so one bad transferOwnership call
///      cannot hand the vault to a typo or an attacker in one step.
contract ArgusVault is Ownable2Step {
    using SafeERC20 for IERC20;

    /// @notice When true, release() is blocked.
    bool public paused;
    /// @notice Most of any one token that one release() may move. 0 = no limit.
    uint256 public perReleaseLimit;
    /// @notice A free-text label the owner can set, so a demo can show an admin call landing.
    string public note;

    event Paused(bool paused);
    event LimitChanged(uint256 oldLimit, uint256 newLimit);
    event NoteChanged(string note);
    event Released(address indexed token, address indexed to, uint256 amount);

    error VaultPaused();
    error OverLimit(uint256 amount, uint256 limit);
    error ZeroAddress();

    constructor(address treasury) Ownable(treasury) {}

    function setPaused(bool p) external onlyOwner {
        paused = p;
        emit Paused(p);
    }

    function setPerReleaseLimit(uint256 limit) external onlyOwner {
        emit LimitChanged(perReleaseLimit, limit);
        perReleaseLimit = limit;
    }

    function setNote(string calldata n) external onlyOwner {
        note = n;
        emit NoteChanged(n);
    }

    /// @notice Move ERC-20 tokens out of the vault. Owner only, respects pause and limit.
    function release(IERC20 token, address to, uint256 amount) external onlyOwner {
        if (paused) revert VaultPaused();
        if (to == address(0)) revert ZeroAddress();
        if (perReleaseLimit != 0 && amount > perReleaseLimit) revert OverLimit(amount, perReleaseLimit);
        token.safeTransfer(to, amount);
        emit Released(address(token), to, amount);
    }
}
