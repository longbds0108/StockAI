// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {VaultBase} from "../VaultBase.sol";
import {MerchantVault} from "../../src/MerchantVault.sol";

contract VaultFuzzTest is VaultBase {
    function testFuzz_depositAndWithdraw(uint256 inAmount, uint256 outAmount) public {
        inAmount = bound(inAmount, 1, type(uint128).max);
        token.mint(owner, inAmount);
        vm.startPrank(owner);
        vault.deposit(inAmount);
        uint256 free = 20 * uint256(USDC) + inAmount;
        if (outAmount == 0) vm.expectRevert(MerchantVault.InvalidAmount.selector);
        else if (outAmount > free) vm.expectRevert(MerchantVault.InsufficientAvailable.selector);
        vault.withdrawFree(outAmount);
        if (outAmount != 0 && outAmount <= free) free -= outAmount;
        vm.stopPrank();
        _money(free, 0);
    }

    /// @dev the contract accepts exactly the deadlines of ADR-006, 4.1, and never overflows
    function testFuzz_deadlines(uint64 a, uint64 c, uint64 s, uint64 i, bool near) public {
        if (near) {
            a = uint64(bound(a, t0 - 1, t0 + 91 days));
            c = uint64(bound(c, t0 - 1, t0 + 91 days));
            s = uint64(bound(s, t0 - 1, t0 + 91 days));
            i = uint64(bound(i, t0 - 1, t0 + 91 days));
        }
        bool valid = a > t0 && c >= a && uint256(s) >= uint256(c) + 1 hours && uint256(i) >= uint256(s) + 1 hours
            && i <= t0 + 90 days;
        if (!valid) vm.expectRevert(MerchantVault.InvalidDeadline.selector);
        vm.prank(owner);
        vault.authorizeOrder(A, supplier, USDC, TERMS, a, c, s, i);
        _is(A, valid ? MerchantVault.OrderState.Authorized : MerchantVault.OrderState.None);
    }

    function testFuzz_policy(uint128 o, uint128 d, uint128 p, uint128 l) public {
        bool valid =
            o > 0 && o <= d && d <= p && l > 0 && o <= 2 * USDC && d <= 4 * USDC && p <= 8 * USDC && l <= 4 * USDC;
        if (!valid) vm.expectRevert(MerchantVault.InvalidPolicy.selector);
        vm.prank(owner);
        vault.setPolicy(o, d, p, l);
    }

    function testFuzz_split(uint128 amount, uint128 toSupplier) public {
        amount = uint128(bound(amount, 1, 2 * USDC));
        _to(A, amount, MerchantVault.OrderState.Disputed);
        if (toSupplier > amount) vm.expectRevert(MerchantVault.AmountOutOfRange.selector);
        vm.prank(resolver);
        vault.resolveDispute(A, toSupplier, PROOF);
        if (toSupplier <= amount) {
            _money(20 * uint256(USDC) - toSupplier, 0);
            assertEq(token.balanceOf(supplier), toSupplier);
        }
    }

    /// @dev the day and period counters equal a plain sum over what was funded in that window
    function testFuzz_windows(uint32[6] memory gaps, uint128[6] memory amounts) public {
        uint256[6] memory at;
        uint256[6] memory sum;
        for (uint256 k; k < 6; k++) {
            vm.warp(block.timestamp + bound(gaps[k], 1, 20 days));
            _times();
            amounts[k] = uint128(bound(amounts[k], 1, 2 * USDC));
            bytes32 id = keccak256(abi.encode(k));
            _authorize(id, amounts[k]);
            uint256 day;
            uint256 period;
            for (uint256 j; j < k; j++) {
                if (at[j] / 1 days == block.timestamp / 1 days) day += sum[j];
                if (at[j] / 30 days == block.timestamp / 30 days) period += sum[j];
            }
            bool fits = day + amounts[k] <= 4 * USDC && period + amounts[k] <= 8 * USDC;
            (bool ok,) = vault.canFund(id);
            assertEq(ok, fits);
            if (!fits) continue;
            _fund(id);
            (at[k], sum[k]) = (block.timestamp, amounts[k]);
            vm.prank(supplier);
            vault.rejectOrder(id); // gives the money back, never the budget
            MerchantVault.Treasury memory t = vault.getTreasury();
            assertEq(t.spentToday, day + amounts[k]);
            assertEq(t.spentPeriod, period + amounts[k]);
        }
    }

    /// @dev a stranger can do nothing to a funded order before a deadline
    function testFuzz_strangers(address who, uint256 pick) public {
        vm.assume(who != owner && who != executor && who != resolver && who != supplier);
        _to(A, USDC, MerchantVault.OrderState.Shipped);
        bytes[12] memory calls = [
            abi.encodeCall(vault.deposit, (1)),
            abi.encodeCall(vault.withdrawFree, (1)),
            abi.encodeCall(vault.setPolicy, (1, 1, 1, 1)),
            abi.encodeCall(vault.setExecutor, (who)),
            abi.encodeCall(vault.setSupplier, (who, true)),
            abi.encodeCall(vault.fundOrder, (A)),
            abi.encodeCall(vault.acceptReceipt, (A)),
            abi.encodeCall(vault.openDispute, (A, PROOF)),
            abi.encodeCall(vault.proposeCancel, (A, t0 + 1)),
            abi.encodeCall(vault.escalateOverdue, (A)),
            abi.encodeCall(vault.refundExpired, (A)),
            abi.encodeCall(vault.freezeNew, ())
        ];
        vm.prank(who);
        (bool ok,) = address(vault).call(calls[pick % calls.length]);
        assertFalse(ok);
        _is(A, MerchantVault.OrderState.Shipped);
        _money(19 * USDC, USDC);
    }
}
