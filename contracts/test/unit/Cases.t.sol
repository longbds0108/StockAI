// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {VaultBase} from "../VaultBase.sol";
import {BadToken} from "../mocks/Tokens.sol";
import {MerchantVault} from "../../src/MerchantVault.sol";
import {MerchantVaultFactory} from "../../src/MerchantVaultFactory.sol";

/// @dev ADR-006, 4.2 (limits) and 4.3 (cases to rule out); numbers in the names are the rows of 4.3.
contract CasesTest is VaultBase {
    function _cannotFund(bytes32 id, bytes4 reason) private {
        (bool ok, bytes4 why) = vault.canFund(id);
        assertFalse(ok);
        assertEq(why, reason);
        vm.expectRevert(reason);
        vm.prank(executor);
        vault.fundOrder(id);
    }

    function _settle(bytes32 id) private {
        _confirm(id);
        _ship(id);
        vm.prank(owner);
        vault.acceptReceipt(id);
    }

    // ---------------------------------------------------------------- creation

    function test_newVaultCannotFundAnything() public {
        MerchantVault fresh = MerchantVault(factory.createVault(owner, executor, resolver));
        assertTrue(factory.isVault(address(fresh)));
        assertFalse(factory.isVault(address(this)));
        assertEq(address(fresh.token()), address(token));
        vm.startPrank(owner);
        fresh.setSupplier(supplier, true);
        vm.expectRevert(MerchantVault.OrderCapExceeded.selector);
        fresh.authorizeOrder(A, supplier, 1, TERMS, tAuth, tConfirm, tShip, tInspect);
    }

    function test_rolesMustDiffer() public {
        address t = address(token);
        address[3][8] memory bad = [
            [address(0), executor, resolver],
            [owner, address(0), resolver],
            [owner, executor, address(0)],
            [owner, owner, resolver],
            [owner, executor, owner],
            [owner, executor, executor],
            [t, executor, resolver],
            [owner, executor, t]
        ];
        for (uint256 i; i < bad.length; i++) {
            vm.expectRevert(MerchantVault.InvalidAddress.selector);
            factory.createVault(bad[i][0], bad[i][1], bad[i][2]);
        }
        vm.expectRevert(MerchantVault.InvalidAddress.selector);
        factory.createVault(owner, t, resolver);
        MerchantVaultFactory noToken = new MerchantVaultFactory(IERC20(address(0)), MerchantVault.Limits(1, 1, 1, 1));
        vm.expectRevert(MerchantVault.InvalidAddress.selector);
        noToken.createVault(owner, executor, resolver);
        MerchantVaultFactory noLimits = new MerchantVaultFactory(IERC20(t), MerchantVault.Limits(0, 1, 1, 1));
        vm.expectRevert(MerchantVault.InvalidPolicy.selector);
        noLimits.createVault(owner, executor, resolver);
    }

    function test_executorAndSupplierAddressesAreChecked() public {
        address[6] memory badSupplier = [address(0), owner, resolver, executor, address(vault), address(token)];
        address[7] memory badExecutor =
            [address(0), owner, resolver, executor, address(vault), address(token), supplier];
        vm.startPrank(owner);
        for (uint256 i; i < badSupplier.length; i++) {
            vm.expectRevert(MerchantVault.InvalidAddress.selector);
            vault.setSupplier(badSupplier[i], true);
        }
        for (uint256 i; i < badExecutor.length; i++) {
            vm.expectRevert(MerchantVault.InvalidAddress.selector);
            vault.setExecutor(badExecutor[i]);
        }
    }

    // ---------------------------------------------------------------- 1, 2, 3, 7: nothing happens twice

    function test_01_02_03_onceOnly() public {
        _to(A, USDC, MerchantVault.OrderState.Funded);
        _cannotFund(A, MerchantVault.InvalidState.selector);
        vm.prank(supplier);
        vault.rejectOrder(A);
        vm.prank(supplier);
        vm.expectRevert(MerchantVault.InvalidState.selector);
        vault.rejectOrder(A);
        vm.warp(tConfirm);
        vm.expectRevert(MerchantVault.InvalidState.selector);
        vault.refundExpired(A);
        _money(20 * USDC, 0);
        // an id is never used again
        _times();
        vm.prank(owner);
        vm.expectRevert(MerchantVault.DuplicateOrder.selector);
        vault.authorizeOrder(A, supplier, USDC, TERMS, tAuth, tConfirm, tShip, tInspect);

        _to(B, USDC, MerchantVault.OrderState.Settled);
        vm.prank(owner);
        vm.expectRevert(MerchantVault.InvalidState.selector);
        vault.acceptReceipt(B);
        assertEq(token.balanceOf(supplier), USDC);
    }

    function test_07_oldProposalsNeverMatchAgain() public {
        _to(A, USDC, MerchantVault.OrderState.Funded);
        vm.prank(owner);
        uint64 first = vault.proposeCancel(A, t0 + 10 hours);
        vm.prank(owner);
        uint64 second = vault.proposeCancel(A, t0 + 10 hours);
        vm.prank(supplier);
        vm.expectRevert(MerchantVault.ProposalMismatch.selector);
        vault.acceptCancel(A, first);
        // nobody accepts their own proposal
        vm.prank(owner);
        vm.expectRevert(MerchantVault.Unauthorized.selector);
        vault.acceptCancel(A, second);
        vm.prank(other);
        vm.expectRevert(MerchantVault.Unauthorized.selector);
        vault.acceptCancel(A, second);
        // a change of state ends it
        _confirm(A);
        vm.prank(supplier);
        vm.expectRevert(MerchantVault.ProposalMismatch.selector);
        vault.acceptCancel(A, second);
        // expiry, to the second
        vm.prank(supplier);
        uint64 third = vault.proposeCancel(A, t0 + 100);
        vm.warp(t0 + 100);
        vm.prank(owner);
        vm.expectRevert(MerchantVault.ProposalExpired.selector);
        vault.acceptCancel(A, third);
        assertEq(vault.getProposal(A).nonce, 3);
        // bounds of the expiry itself
        vm.startPrank(owner);
        vm.expectRevert(MerchantVault.InvalidDeadline.selector);
        vault.proposeCancel(A, uint64(block.timestamp));
        vm.expectRevert(MerchantVault.InvalidDeadline.selector);
        vault.proposeCancel(A, uint64(block.timestamp + 30 days + 1));
        vault.proposeCancel(A, uint64(block.timestamp + 30 days));
        vm.stopPrank();
        vm.prank(supplier);
        vault.acceptCancel(A, 4);
        _is(A, MerchantVault.OrderState.Refunded);
    }

    function test_07_anotherVaultHasItsOwnOrders() public {
        MerchantVault second = MerchantVault(factory.createVault(owner, executor, resolver));
        _authorize(A, USDC);
        vm.prank(executor);
        vm.expectRevert(MerchantVault.InvalidState.selector);
        second.fundOrder(A);
    }

    // ---------------------------------------------------------------- 5, 8: withdrawal and executor

    function test_05_lockedMoneyIsOutOfReach() public {
        _to(A, 2 * USDC, MerchantVault.OrderState.Funded);
        vm.startPrank(owner);
        vm.expectRevert(MerchantVault.InsufficientAvailable.selector);
        vault.withdrawFree(18 * USDC + 1);
        vm.expectRevert(MerchantVault.InvalidAmount.selector);
        vault.withdrawFree(0);
        vm.expectRevert(MerchantVault.InvalidAmount.selector);
        vault.deposit(0);
        vm.expectEmit(address(vault));
        emit MerchantVault.Withdrawn(owner, 18 * USDC);
        vault.withdrawFree(18 * USDC);
        vm.stopPrank();
        _money(0, 2 * USDC);
        assertEq(token.balanceOf(owner), 98 * USDC);
    }

    function test_08_replacedExecutorLosesAccess() public {
        _authorize(A, USDC);
        vm.prank(owner);
        vault.setExecutor(other);
        vm.prank(executor);
        vm.expectRevert(MerchantVault.Unauthorized.selector);
        vault.fundOrder(A);
        vm.prank(other);
        vm.expectRevert(MerchantVault.StaleAuthorization.selector);
        vault.fundOrder(A);
    }

    // ---------------------------------------------------------------- 6: reentrancy

    function test_06_noMoneyFunctionCanBeReentered() public {
        _to(A, USDC, MerchantVault.OrderState.Shipped);
        _to(B, USDC, MerchantVault.OrderState.Shipped);
        // the token calls back while order A is paid. Even if the caller were allowed, the guard answers first.
        bytes[7] memory calls = [
            abi.encodeCall(vault.acceptReceipt, (B)),
            abi.encodeCall(vault.withdrawFree, (1)),
            abi.encodeCall(vault.deposit, (1)),
            abi.encodeCall(vault.fundOrder, (B)),
            abi.encodeCall(vault.refundExpired, (B)),
            abi.encodeCall(vault.resolveDispute, (B, 1, PROOF)),
            abi.encodeCall(vault.acceptCancel, (B, 1))
        ];
        for (uint256 i; i < calls.length; i++) {
            uint256 snap = vm.snapshotState();
            token.setCall(address(vault), calls[i]);
            vm.prank(owner);
            vault.acceptReceipt(A);
            assertFalse(token.reentered(), "reentered");
            bytes4 e = token.reentryError();
            assertTrue(
                e == ReentrancyGuard.ReentrancyGuardReentrantCall.selector || e == MerchantVault.Unauthorized.selector,
                "reason"
            );
            assertEq(token.balanceOf(supplier), USDC);
            _is(B, MerchantVault.OrderState.Shipped);
            vm.revertToState(snap);
        }
    }

    // ---------------------------------------------------------------- 9: freeze

    function test_09_freezeStopsNewSpendingOnly() public {
        _to(A, USDC, MerchantVault.OrderState.Funded);
        _authorize(B, USDC);
        vm.startPrank(owner);
        vault.freezeNew();
        vm.expectRevert(MerchantVault.InvalidState.selector);
        vault.freezeNew();
        vm.expectRevert(MerchantVault.Frozen.selector);
        vault.authorizeOrder(keccak256("C"), supplier, USDC, TERMS, tAuth, tConfirm, tShip, tInspect);
        vm.stopPrank();
        _cannotFund(B, MerchantVault.Frozen.selector);
        // changing the limits does not unfreeze
        vm.prank(owner);
        vault.setPolicy(1, 1, 1, 1);
        assertTrue(vault.frozen());
        // every way out works
        uint256 snap = vm.snapshotState();
        _settle(A);
        vm.revertToState(snap);
        _confirm(A);
        vm.prank(supplier);
        vault.openDispute(A, PROOF);
        vm.prank(resolver);
        vault.resolveDispute(A, 1, PROOF);
        vm.startPrank(owner);
        vault.revokeOrder(B);
        vault.withdrawFree(vault.freeBalance());
        vault.unfreezeNew();
        vm.expectRevert(MerchantVault.InvalidState.selector);
        vault.unfreezeNew();
        vm.stopPrank();
    }

    function test_09_unfreezingDoesNotReviveOldAuthorizations() public {
        _authorize(A, USDC);
        vm.startPrank(owner);
        vault.freezeNew();
        vault.unfreezeNew();
        vm.stopPrank();
        _cannotFund(A, MerchantVault.StaleAuthorization.selector);
    }

    // ---------------------------------------------------------------- 11: input of an authorization

    function test_11_deadlines() public {
        uint64[4][10] memory bad = [
            [t0, tConfirm, tShip, tInspect], // expiry not in the future
            [uint64(0), 0, 0, 0],
            [tAuth, tAuth - 1, tShip, tInspect], // confirm before expiry
            [tAuth, tConfirm, tConfirm, tInspect], // equal
            [tAuth, tConfirm, tConfirm + 1 hours - 1, tInspect], // less than an hour
            [tAuth, tConfirm, tShip, tShip + 1 hours - 1],
            [tAuth, tShip, tConfirm, tInspect], // reversed
            [tAuth, tConfirm, tShip, t0 + 90 days + 1], // too long
            [tAuth * 1000, tConfirm * 1000, tShip * 1000, tInspect * 1000], // milliseconds
            [type(uint64).max, type(uint64).max, type(uint64).max, type(uint64).max]
        ];
        vm.startPrank(owner);
        for (uint256 i; i < bad.length; i++) {
            vm.expectRevert(MerchantVault.InvalidDeadline.selector);
            vault.authorizeOrder(A, supplier, USDC, TERMS, bad[i][0], bad[i][1], bad[i][2], bad[i][3]);
        }
        // the edges themselves are fine
        vault.authorizeOrder(A, supplier, USDC, TERMS, tAuth, tAuth, tAuth + 1 hours, t0 + 90 days);
    }

    function test_authorizationInput() public {
        vm.startPrank(owner);
        vm.expectRevert(MerchantVault.InvalidHash.selector);
        vault.authorizeOrder(bytes32(0), supplier, USDC, TERMS, tAuth, tConfirm, tShip, tInspect);
        vm.expectRevert(MerchantVault.InvalidHash.selector);
        vault.authorizeOrder(A, supplier, USDC, bytes32(0), tAuth, tConfirm, tShip, tInspect);
        vm.expectRevert(MerchantVault.InvalidAmount.selector);
        vault.authorizeOrder(A, supplier, 0, TERMS, tAuth, tConfirm, tShip, tInspect);
        vm.expectRevert(MerchantVault.OrderCapExceeded.selector);
        vault.authorizeOrder(A, supplier, 2 * USDC + 1, TERMS, tAuth, tConfirm, tShip, tInspect);
        vm.expectRevert(MerchantVault.SupplierNotAllowed.selector);
        vault.authorizeOrder(A, other, USDC, TERMS, tAuth, tConfirm, tShip, tInspect);
        vm.stopPrank();
        // zero hashes later on
        _to(A, USDC, MerchantVault.OrderState.Confirmed);
        vm.startPrank(supplier);
        vm.expectRevert(MerchantVault.InvalidHash.selector);
        vault.markShipped(A, bytes32(0));
        vm.expectRevert(MerchantVault.InvalidHash.selector);
        vault.openDispute(A, bytes32(0));
        vault.openDispute(A, PROOF);
        vm.stopPrank();
        vm.prank(resolver);
        vm.expectRevert(MerchantVault.InvalidHash.selector);
        vault.resolveDispute(A, 1, bytes32(0));
    }

    // ---------------------------------------------------------------- 12: supplier's address changed

    function test_12_supplierSwitchedOffOrOnAgain() public {
        _authorize(A, USDC);
        vm.prank(owner);
        vault.setSupplier(supplier, false);
        _cannotFund(A, MerchantVault.SupplierNotAllowed.selector);
        vm.prank(owner);
        vault.setSupplier(supplier, true);
        _cannotFund(A, MerchantVault.StaleAuthorization.selector);
        // after funding the address is fixed for that order
        _to(B, USDC, MerchantVault.OrderState.Funded);
        vm.startPrank(owner);
        vault.setSupplier(supplier, false);
        vault.setSupplier(other, true);
        vm.stopPrank();
        _settle(B);
        assertEq(token.balanceOf(supplier), USDC);
        assertEq(token.balanceOf(other), 0);
    }

    // ---------------------------------------------------------------- 16, 18: a token that misbehaves

    function test_16_failedTransferChangesNothing() public {
        _to(A, USDC, MerchantVault.OrderState.Shipped);
        BadToken.Mode[3] memory bad = [BadToken.Mode.ReturnFalse, BadToken.Mode.Revert, BadToken.Mode.Fee];
        for (uint256 i; i < bad.length; i++) {
            token.set(bad[i]);
            vm.startPrank(owner);
            vm.expectRevert();
            vault.acceptReceipt(A);
            vm.expectRevert();
            vault.withdrawFree(1);
            vm.expectRevert();
            vault.deposit(USDC);
            vm.stopPrank();
            _is(A, MerchantVault.OrderState.Shipped);
            _money(19 * USDC, USDC);
        }
    }

    /// @dev money lying in the vault uncredited must not hide a deposit that arrived short
    function test_16_shortDepositIsRefusedEvenWithASurplus() public {
        token.mint(address(vault), 5 * USDC);
        token.set(BadToken.Mode.Fee);
        vm.prank(owner);
        vm.expectRevert(MerchantVault.TransferMismatch.selector);
        vault.deposit(USDC);
        _money(20 * USDC, 0);
    }

    function test_16_blockedSupplierCanStillEndWithARefund() public {
        _to(A, USDC, MerchantVault.OrderState.Disputed);
        token.setBlocked(supplier);
        vm.startPrank(resolver);
        vm.expectRevert("blocked");
        vault.resolveDispute(A, 1, PROOF);
        vault.resolveDispute(A, 0, PROOF);
        vm.stopPrank();
        _money(20 * USDC, 0);
    }

    function test_18_missingMoneyStopsNewFundingNotTheWaysOut() public {
        _to(A, USDC, MerchantVault.OrderState.Shipped);
        _authorize(B, USDC);
        token.burn(address(vault), 1);
        _cannotFund(B, MerchantVault.Insolvent.selector);
        vm.prank(owner);
        vm.expectRevert(MerchantVault.Insolvent.selector);
        vault.withdrawFree(1);
        vm.prank(owner);
        vm.expectRevert(MerchantVault.Insolvent.selector);
        vault.deposit(USDC);
        vm.prank(owner);
        vault.acceptReceipt(A);
        assertEq(token.balanceOf(supplier), USDC);
    }

    function test_17d_directTransferIsNotCredited() public {
        token.mint(address(vault), 5 * USDC);
        _money(20 * USDC, 0);
        assertEq(vault.getTreasury().balance, 25 * USDC);
        vm.deal(address(this), 1 ether);
        (bool ok,) = address(vault).call{value: 1}("");
        assertFalse(ok, "native money is refused");
    }

    // ---------------------------------------------------------------- 4.2: limits

    function _setPolicy(uint128 o, uint128 d, uint128 p, uint128 l) private {
        vm.prank(owner);
        vault.setPolicy(o, d, p, l);
    }

    function test_policyBounds() public {
        uint128 u = USDC;
        uint128[4][9] memory bad = [
            [uint128(0), 4 * u, 8 * u, 4 * u],
            [2 * u, 1 * u, 8 * u, 4 * u],
            [2 * u, 4 * u, 3 * u, 4 * u],
            [2 * u, 4 * u, 8 * u, 0],
            [2 * u + 1, 4 * u, 8 * u, 4 * u],
            [2 * u, 4 * u + 1, 8 * u, 4 * u],
            [2 * u, 4 * u, 8 * u + 1, 4 * u],
            [2 * u, 4 * u, 8 * u, 4 * u + 1],
            [uint128(0), 0, 0, 0]
        ];
        vm.startPrank(owner);
        for (uint256 i; i < bad.length; i++) {
            vm.expectRevert(MerchantVault.InvalidPolicy.selector);
            vault.setPolicy(bad[i][0], bad[i][1], bad[i][2], bad[i][3]);
        }
        vm.stopPrank();
        (MerchantVault.Limits memory l, uint64 version, bool isFrozen, address ex) = vault.getPolicy();
        assertEq(l.maxOrder, 2 * u);
        assertEq(version, 1);
        assertFalse(isFrozen);
        assertEq(ex, executor);
    }

    function test_changedPolicyMakesAuthorizationsStale() public {
        _authorize(A, USDC);
        _setPolicy(2 * USDC, 4 * USDC, 8 * USDC, 4 * USDC);
        _cannotFund(A, MerchantVault.StaleAuthorization.selector);
    }

    function _next(uint256 n) private pure returns (bytes32) {
        return keccak256(abi.encode("order", n));
    }

    function test_dailyLimit_exactAndOneAbove_refundGivesNothingBack() public {
        _to(_next(1), 2 * USDC, MerchantVault.OrderState.Refunded);
        _to(_next(2), 2 * USDC, MerchantVault.OrderState.Funded); // exactly 4 today
        _authorize(_next(3), 1);
        _cannotFund(_next(3), MerchantVault.DailyCapExceeded.selector);
        assertEq(vault.getTreasury().spentToday, 4 * USDC);
        // last second of the UTC day, then the next day
        vm.warp((t0 / 1 days) * 1 days + 1 days - 1);
        _times();
        _authorize(_next(4), 1);
        _cannotFund(_next(4), MerchantVault.DailyCapExceeded.selector);
        vm.warp(block.timestamp + 1);
        _fund(_next(4));
        MerchantVault.Treasury memory t = vault.getTreasury();
        assertEq(t.spentToday, 1);
        assertEq(t.spentPeriod, 4 * USDC + 1);
    }

    function test_periodLimit_andReset() public {
        for (uint256 d; d < 2; d++) {
            _to(_next(d * 2), 2 * USDC, MerchantVault.OrderState.Settled);
            _to(_next(d * 2 + 1), 2 * USDC, MerchantVault.OrderState.Settled);
            vm.warp(block.timestamp + 1 days);
            _times();
        }
        assertEq(vault.getTreasury().spentPeriod, 8 * USDC);
        _authorize(A, 1);
        _cannotFund(A, MerchantVault.PeriodCapExceeded.selector);
        vm.warp((block.timestamp / 30 days + 1) * 30 days);
        _times();
        assertEq(vault.getTreasury().spentPeriod, 0);
        _to(B, 2 * USDC, MerchantVault.OrderState.Funded);
    }

    function test_lockedLimit_fallsWhenAnOrderCloses() public {
        _setPolicy(2 * USDC, 4 * USDC, 8 * USDC, 3 * USDC);
        _to(_next(1), 2 * USDC, MerchantVault.OrderState.Funded);
        _authorize(_next(2), USDC + 1);
        _cannotFund(_next(2), MerchantVault.LockedCapExceeded.selector);
        vm.prank(supplier);
        vault.rejectOrder(_next(1));
        (bool ok,) = vault.canFund(_next(2));
        assertTrue(ok);
        _fund(_next(2));
    }

    function test_notEnoughFree() public {
        vm.prank(owner);
        vault.withdrawFree(19 * USDC);
        _authorize(A, USDC + 1);
        _cannotFund(A, MerchantVault.InsufficientAvailable.selector);
        _to(B, USDC, MerchantVault.OrderState.Funded);
        _money(0, USDC);
    }

    function test_loweringTheLimitKeepsTheCounter() public {
        _to(_next(1), 2 * USDC, MerchantVault.OrderState.Funded);
        _setPolicy(USDC, USDC, USDC, USDC);
        _authorize(_next(2), 1);
        _cannotFund(_next(2), MerchantVault.DailyCapExceeded.selector);
        _confirm(_next(1)); // the running order is not touched
    }
}
