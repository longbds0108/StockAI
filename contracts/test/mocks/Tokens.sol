// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";

/// @dev TEST ONLY. Stands in for USDC (6 decimals) on a local chain.
contract MockUSDC6 is ERC20("Mock USDC (test)", "mUSDC") {
    function decimals() public pure override returns (uint8) {
        return 6;
    }

    function mint(address to, uint256 amount) external {
        _mint(to, amount);
    }

    function burn(address from, uint256 amount) external {
        _burn(from, amount);
    }
}

/// @dev TEST ONLY. Misbehaves in one chosen way.
contract BadToken is MockUSDC6 {
    enum Mode {
        Good,
        ReturnFalse,
        Revert,
        Fee,
        Reenter
    }

    Mode public mode;
    address public blocked;
    address public target;
    bytes public call;
    bool public reentered;
    bytes4 public reentryError;

    function set(Mode m) external {
        mode = m;
    }

    function setBlocked(address a) external {
        blocked = a;
    }

    function setCall(address t, bytes calldata c) external {
        (target, call, mode) = (t, c, Mode.Reenter);
    }

    function _move(address from, address to, uint256 amount) private returns (bool) {
        require(to != blocked && from != blocked, "blocked");
        if (mode == Mode.ReturnFalse) return false;
        if (mode == Mode.Revert) revert("token down");
        if (mode == Mode.Reenter) {
            (bool ok, bytes memory data) = target.call(call);
            reentered = ok;
            reentryError = data.length >= 4 ? bytes4(data) : bytes4(0);
        }
        _transfer(from, to, amount);
        if (mode == Mode.Fee) _burn(to, 1);
        return true;
    }

    function transfer(address to, uint256 amount) public override returns (bool) {
        return _move(msg.sender, to, amount);
    }

    function transferFrom(address from, address to, uint256 amount) public override returns (bool) {
        _spendAllowance(from, msg.sender, amount);
        return _move(from, to, amount);
    }
}
