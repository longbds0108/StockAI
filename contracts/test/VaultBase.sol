// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Test} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {MerchantVault} from "../src/MerchantVault.sol";
import {MerchantVaultFactory} from "../src/MerchantVaultFactory.sol";
import {BadToken} from "./mocks/Tokens.sol";

abstract contract VaultBase is Test {
    uint128 internal constant USDC = 1e6;
    address internal owner = makeAddr("owner");
    address internal executor = makeAddr("executor");
    address internal resolver = makeAddr("resolver");
    address internal supplier = makeAddr("supplier");
    address internal other = makeAddr("other");

    BadToken internal token;
    MerchantVaultFactory internal factory;
    MerchantVault internal vault;

    bytes32 internal constant TERMS = keccak256("terms");
    bytes32 internal constant PROOF = keccak256("proof");
    bytes32 internal constant A = keccak256("order A");
    bytes32 internal constant B = keccak256("order B");

    uint64 internal t0;
    uint64 internal tAuth;
    uint64 internal tConfirm;
    uint64 internal tShip;
    uint64 internal tInspect;

    function setUp() public virtual {
        // 2026-12-25 00:00 UTC, the start of a UTC day in the middle of a 30-day window
        vm.warp(1_798_156_800);
        token = new BadToken();
        factory = new MerchantVaultFactory(
            IERC20(address(token)), MerchantVault.Limits(2 * USDC, 4 * USDC, 8 * USDC, 4 * USDC)
        );
        vault = MerchantVault(factory.createVault(owner, executor, resolver));
        vm.startPrank(owner);
        vault.setPolicy(2 * USDC, 4 * USDC, 8 * USDC, 4 * USDC);
        vault.setSupplier(supplier, true);
        token.approve(address(vault), type(uint256).max);
        vm.stopPrank();
        token.mint(owner, 100 * USDC);
        vm.prank(owner);
        vault.deposit(20 * USDC);
        _times();
    }

    function _times() internal {
        t0 = uint64(block.timestamp);
        tAuth = t0 + 1 hours;
        tConfirm = t0 + 2 hours;
        tShip = t0 + 4 hours;
        tInspect = t0 + 8 hours;
    }

    function _authorize(bytes32 id, uint128 amount) internal {
        vm.prank(owner);
        vault.authorizeOrder(id, supplier, amount, TERMS, tAuth, tConfirm, tShip, tInspect);
    }

    function _fund(bytes32 id) internal {
        vm.prank(executor);
        vault.fundOrder(id);
    }

    function _confirm(bytes32 id) internal {
        vm.prank(supplier);
        vault.confirmOrder(id);
    }

    function _ship(bytes32 id) internal {
        vm.prank(supplier);
        vault.markShipped(id, PROOF);
    }

    /// @dev brings a new order of `amount` to the wanted state
    function _to(bytes32 id, uint128 amount, MerchantVault.OrderState s) internal {
        if (s == MerchantVault.OrderState.None) return;
        _authorize(id, amount);
        if (s == MerchantVault.OrderState.Authorized) return;
        if (s == MerchantVault.OrderState.Revoked) {
            vm.prank(owner);
            vault.revokeOrder(id);
            return;
        }
        _fund(id);
        if (s == MerchantVault.OrderState.Funded) return;
        if (s == MerchantVault.OrderState.Refunded) {
            vm.prank(supplier);
            vault.rejectOrder(id);
            return;
        }
        _confirm(id);
        if (s == MerchantVault.OrderState.Confirmed) return;
        _ship(id);
        if (s == MerchantVault.OrderState.Shipped) return;
        if (s == MerchantVault.OrderState.Settled) {
            vm.prank(owner);
            vault.acceptReceipt(id);
            return;
        }
        vm.prank(owner);
        vault.openDispute(id, PROOF);
        if (s == MerchantVault.OrderState.Disputed) return;
        vm.prank(resolver);
        vault.resolveDispute(id, amount / 2, PROOF);
    }

    function _state(bytes32 id) internal view returns (MerchantVault.OrderState) {
        return vault.getOrder(id).state;
    }

    function _is(bytes32 id, MerchantVault.OrderState s) internal view {
        assertEq(uint8(_state(id)), uint8(s), "state");
    }

    function _money(uint256 free, uint256 locked) internal view {
        assertEq(vault.freeBalance(), free, "free");
        assertEq(vault.lockedBalance(), locked, "locked");
        assertGe(token.balanceOf(address(vault)), free + locked, "solvent");
    }
}
