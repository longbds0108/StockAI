// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {VaultBase} from "../VaultBase.sol";
import {MerchantVault} from "../../src/MerchantVault.sol";

/// @dev ADR-006, 4.1: every transition for the right caller, every wrong caller, every wrong state, every deadline edge.
contract TransitionsTest is VaultBase {
    MerchantVault.OrderState[10] private all = [
        MerchantVault.OrderState.None,
        MerchantVault.OrderState.Authorized,
        MerchantVault.OrderState.Funded,
        MerchantVault.OrderState.Confirmed,
        MerchantVault.OrderState.Shipped,
        MerchantVault.OrderState.Disputed,
        MerchantVault.OrderState.Settled,
        MerchantVault.OrderState.Refunded,
        MerchantVault.OrderState.PartiallySettled,
        MerchantVault.OrderState.Revoked
    ];

    /// @dev `data` from `who` works in the states of `allowed` (bit per state) and reverts with InvalidState elsewhere
    function _onlyIn(uint256 allowed, address who, bytes memory data) private {
        for (uint256 i; i < all.length; i++) {
            uint256 snap = vm.snapshotState();
            _to(A, 2 * USDC, all[i]);
            vm.prank(who);
            (bool ok, bytes memory err) = address(vault).call(data);
            if (allowed & (1 << i) != 0) {
                assertTrue(ok, "should work");
            } else {
                assertFalse(ok, "should be refused");
                assertEq(bytes4(err), MerchantVault.InvalidState.selector, "reason");
            }
            vm.revertToState(snap);
        }
    }

    /// @dev every known address except `allowed` is refused in state `s`
    function _onlyBy(MerchantVault.OrderState s, address allowed, address allowed2, bytes memory data) private {
        address[6] memory who = [owner, executor, resolver, supplier, other, address(factory)];
        _to(A, 2 * USDC, s);
        for (uint256 i; i < who.length; i++) {
            if (who[i] == allowed || who[i] == allowed2) continue;
            vm.expectRevert(MerchantVault.Unauthorized.selector);
            vm.prank(who[i]);
            (bool ok,) = address(vault).call(data);
            ok;
        }
        _is(A, s);
    }

    uint256 private constant AUTHORIZED = 1 << 1;
    uint256 private constant FUNDED = 1 << 2;
    uint256 private constant CONFIRMED = 1 << 3;
    uint256 private constant SHIPPED = 1 << 4;
    uint256 private constant DISPUTED = 1 << 5;

    function test_states_everyCallOnlyWhereTheTableAllowsIt() public {
        _onlyIn(AUTHORIZED, owner, abi.encodeCall(vault.revokeOrder, (A)));
        _onlyIn(AUTHORIZED, executor, abi.encodeCall(vault.fundOrder, (A)));
        _onlyIn(FUNDED, supplier, abi.encodeCall(vault.confirmOrder, (A)));
        _onlyIn(FUNDED, supplier, abi.encodeCall(vault.rejectOrder, (A)));
        _onlyIn(CONFIRMED, supplier, abi.encodeCall(vault.markShipped, (A, PROOF)));
        _onlyIn(SHIPPED, owner, abi.encodeCall(vault.acceptReceipt, (A)));
        _onlyIn(CONFIRMED | SHIPPED, owner, abi.encodeCall(vault.openDispute, (A, PROOF)));
        _onlyIn(CONFIRMED | SHIPPED, supplier, abi.encodeCall(vault.openDispute, (A, PROOF)));
        _onlyIn(DISPUTED, resolver, abi.encodeCall(vault.resolveDispute, (A, 1, PROOF)));
        _onlyIn(FUNDED | CONFIRMED | SHIPPED, owner, abi.encodeCall(vault.proposeCancel, (A, t0 + 1 hours)));
        _onlyIn(FUNDED | CONFIRMED | SHIPPED, supplier, abi.encodeCall(vault.proposeCancel, (A, t0 + 1 hours)));
    }

    function test_states_timeoutsAndAgreementsOnlyWhereTheTableAllowsThem() public {
        for (uint256 i; i < all.length; i++) {
            uint256 snap = vm.snapshotState();
            _to(A, 2 * USDC, all[i]);
            vm.warp(t0 + 30 days);
            uint256 bit = 1 << i;
            _try(bit & (FUNDED | CONFIRMED) != 0, other, abi.encodeCall(vault.refundExpired, (A)));
            _try(bit & SHIPPED != 0, other, abi.encodeCall(vault.escalateOverdue, (A)));
            vm.revertToState(snap);
            snap = vm.snapshotState();
            _to(A, 2 * USDC, all[i]);
            vm.warp(t0 + 30 days);
            _try(bit & DISPUTED != 0, owner, abi.encodeCall(vault.proposeSettlement, (A, 1, t0 + 31 days)));
            _try(bit & DISPUTED != 0, supplier, abi.encodeCall(vault.acceptSettlement, (A, 1, 1)));
            _try(false, supplier, abi.encodeCall(vault.acceptCancel, (A, 1)));
            vm.revertToState(snap);
        }
    }

    function _try(bool works, address who, bytes memory data) private {
        vm.prank(who);
        (bool ok,) = address(vault).call(data);
        assertEq(ok, works);
    }

    function test_callers_everyoneElseIsRefused() public {
        uint256 snap = vm.snapshotState();
        _onlyBy(MerchantVault.OrderState.Authorized, owner, owner, abi.encodeCall(vault.revokeOrder, (A)));
        vm.revertToState(snap);
        _onlyBy(MerchantVault.OrderState.Authorized, executor, executor, abi.encodeCall(vault.fundOrder, (A)));
        vm.revertToState(snap);
        _onlyBy(MerchantVault.OrderState.Funded, supplier, supplier, abi.encodeCall(vault.confirmOrder, (A)));
        vm.revertToState(snap);
        _onlyBy(MerchantVault.OrderState.Funded, supplier, supplier, abi.encodeCall(vault.rejectOrder, (A)));
        vm.revertToState(snap);
        _onlyBy(MerchantVault.OrderState.Confirmed, supplier, supplier, abi.encodeCall(vault.markShipped, (A, PROOF)));
        vm.revertToState(snap);
        _onlyBy(MerchantVault.OrderState.Shipped, owner, owner, abi.encodeCall(vault.acceptReceipt, (A)));
        vm.revertToState(snap);
        _onlyBy(MerchantVault.OrderState.Shipped, owner, supplier, abi.encodeCall(vault.openDispute, (A, PROOF)));
        vm.revertToState(snap);
        _onlyBy(
            MerchantVault.OrderState.Disputed, resolver, resolver, abi.encodeCall(vault.resolveDispute, (A, 1, PROOF))
        );
        vm.revertToState(snap);
        _onlyBy(
            MerchantVault.OrderState.Funded, owner, supplier, abi.encodeCall(vault.proposeCancel, (A, t0 + 1 hours))
        );
        vm.revertToState(snap);
        _onlyBy(
            MerchantVault.OrderState.Disputed,
            owner,
            owner,
            abi.encodeCall(vault.proposeSettlement, (A, 1, t0 + 1 hours))
        );
    }

    function test_callers_ownerFunctionsAreForTheOwnerOnly() public {
        _onlyBy(MerchantVault.OrderState.None, owner, owner, abi.encodeCall(vault.deposit, (1)));
        _onlyBy(MerchantVault.OrderState.None, owner, owner, abi.encodeCall(vault.withdrawFree, (1)));
        _onlyBy(MerchantVault.OrderState.None, owner, owner, abi.encodeCall(vault.setPolicy, (1, 1, 1, 1)));
        _onlyBy(MerchantVault.OrderState.None, owner, owner, abi.encodeCall(vault.setExecutor, (other)));
        _onlyBy(MerchantVault.OrderState.None, owner, owner, abi.encodeCall(vault.setSupplier, (other, true)));
        _onlyBy(MerchantVault.OrderState.None, owner, owner, abi.encodeCall(vault.freezeNew, ()));
        _onlyBy(MerchantVault.OrderState.None, owner, owner, abi.encodeCall(vault.unfreezeNew, ()));
        _onlyBy(
            MerchantVault.OrderState.None,
            owner,
            owner,
            abi.encodeCall(vault.authorizeOrder, (A, supplier, USDC, TERMS, tAuth, tConfirm, tShip, tInspect))
        );
    }

    // ---------------------------------------------------------------- money of each path

    function test_T1_T3_T4_T7_T9_paysTheSupplierOnce() public {
        _authorize(A, 2 * USDC);
        _money(20 * USDC, 0); // an authorization reserves nothing
        vm.expectEmit(address(vault));
        emit MerchantVault.OrderFunded(A, supplier, 2 * USDC);
        _fund(A);
        _money(18 * USDC, 2 * USDC);
        _confirm(A);
        vm.expectEmit(address(vault));
        emit MerchantVault.OrderShipped(A, PROOF);
        _ship(A);
        vm.expectEmit(address(vault));
        emit MerchantVault.OrderSettled(A, supplier, 2 * USDC);
        vm.prank(owner);
        vault.acceptReceipt(A);
        _money(18 * USDC, 0);
        assertEq(token.balanceOf(supplier), 2 * USDC);
        MerchantVault.Order memory o = vault.getOrder(A);
        assertEq(o.released, 2 * USDC);
        assertEq(o.refunded, 0);
        _is(A, MerchantVault.OrderState.Settled);
    }

    function test_T5_T6_T8_T12_refundsStayInTheVault() public {
        uint256 snap = vm.snapshotState();
        _to(A, 2 * USDC, MerchantVault.OrderState.Funded);
        vm.prank(supplier);
        vault.rejectOrder(A);
        _refunded();
        vm.revertToState(snap);

        _to(A, 2 * USDC, MerchantVault.OrderState.Funded);
        vm.warp(tConfirm);
        vault.refundExpired(A);
        _refunded();
        vm.revertToState(snap);

        _to(A, 2 * USDC, MerchantVault.OrderState.Confirmed);
        vm.warp(tShip);
        vault.refundExpired(A);
        _refunded();
        vm.revertToState(snap);

        _to(A, 2 * USDC, MerchantVault.OrderState.Shipped);
        vm.prank(supplier);
        uint64 n = vault.proposeCancel(A, t0 + 1 hours);
        vm.prank(owner);
        vault.acceptCancel(A, n);
        _refunded();
    }

    function _refunded() private view {
        _is(A, MerchantVault.OrderState.Refunded);
        _money(20 * USDC, 0);
        assertEq(token.balanceOf(supplier), 0);
        assertEq(vault.getOrder(A).refunded, 2 * USDC);
    }

    function test_T13_everySplit() public {
        uint128[5] memory split = [uint128(0), 1, 2 * USDC - 1, 2 * USDC, 2 * USDC + 1];
        for (uint256 i; i < split.length; i++) {
            uint256 snap = vm.snapshotState();
            _to(A, 2 * USDC, MerchantVault.OrderState.Disputed);
            if (split[i] > 2 * USDC) vm.expectRevert(MerchantVault.AmountOutOfRange.selector);
            vm.prank(resolver);
            vault.resolveDispute(A, split[i], PROOF);
            if (split[i] <= 2 * USDC) {
                assertEq(token.balanceOf(supplier), split[i]);
                _money(20 * USDC - split[i], 0);
                MerchantVault.Order memory o = vault.getOrder(A);
                assertEq(o.released + o.refunded, o.amount);
                _is(
                    A,
                    split[i] == 0
                        ? MerchantVault.OrderState.Refunded
                        : split[i] == 2 * USDC
                            ? MerchantVault.OrderState.Settled
                            : MerchantVault.OrderState.PartiallySettled
                );
            }
            vm.revertToState(snap);
        }
    }

    function test_T14_settlementNeedsBothSidesAndSevenDays() public {
        _to(A, 2 * USDC, MerchantVault.OrderState.Disputed);
        vm.warp(t0 + 7 days - 1);
        vm.prank(owner);
        vm.expectRevert(MerchantVault.DeadlineNotReached.selector);
        vault.proposeSettlement(A, USDC, t0 + 8 days);
        vm.warp(t0 + 7 days);
        vm.startPrank(owner);
        vm.expectRevert(MerchantVault.AmountOutOfRange.selector);
        vault.proposeSettlement(A, 2 * USDC + 1, t0 + 8 days);
        uint64 n = vault.proposeSettlement(A, USDC, t0 + 8 days);
        vm.expectRevert(MerchantVault.Unauthorized.selector);
        vault.acceptSettlement(A, n, USDC);
        vm.stopPrank();
        vm.startPrank(supplier);
        vm.expectRevert(MerchantVault.ProposalMismatch.selector);
        vault.acceptSettlement(A, n, USDC + 1);
        vm.expectRevert(MerchantVault.ProposalMismatch.selector);
        vault.acceptSettlement(A, n + 1, USDC);
        vault.acceptSettlement(A, n, USDC);
        vm.stopPrank();
        _is(A, MerchantVault.OrderState.PartiallySettled);
        assertEq(token.balanceOf(supplier), USDC);
        _money(19 * USDC, 0);
    }

    function test_T13_stillPossibleAfterSevenDaysAndEndsTheProposal() public {
        _to(A, 2 * USDC, MerchantVault.OrderState.Disputed);
        vm.warp(t0 + 20 days);
        vm.prank(owner);
        uint64 n = vault.proposeSettlement(A, USDC, t0 + 21 days);
        vm.prank(resolver);
        vault.resolveDispute(A, 0, PROOF);
        vm.prank(supplier);
        vm.expectRevert(MerchantVault.InvalidState.selector);
        vault.acceptSettlement(A, n, USDC);
    }

    // ---------------------------------------------------------------- one second before, at the deadline

    function test_edges_noMomentBelongsToBothSides() public {
        uint256 snap = vm.snapshotState();
        // authorization
        _authorize(A, USDC);
        vm.warp(tAuth - 1);
        vm.prank(other);
        vm.expectRevert(MerchantVault.Unauthorized.selector);
        vault.revokeOrder(A);
        uint256 mid = vm.snapshotState();
        _fund(A);
        vm.revertToState(mid);
        vm.warp(tAuth);
        vm.prank(executor);
        vm.expectRevert(MerchantVault.DeadlinePassed.selector);
        vault.fundOrder(A);
        vm.prank(other);
        vault.revokeOrder(A);
        _is(A, MerchantVault.OrderState.Revoked);
        vm.revertToState(snap);

        // confirmation
        _to(A, USDC, MerchantVault.OrderState.Funded);
        vm.warp(tConfirm - 1);
        vm.expectRevert(MerchantVault.DeadlineNotReached.selector);
        vault.refundExpired(A);
        mid = vm.snapshotState();
        _confirm(A);
        vm.revertToState(mid);
        vm.warp(tConfirm);
        vm.prank(supplier);
        vm.expectRevert(MerchantVault.DeadlinePassed.selector);
        vault.confirmOrder(A);
        vault.refundExpired(A);
        vm.revertToState(snap);

        // shipping, and a dispute from Confirmed
        _to(A, USDC, MerchantVault.OrderState.Confirmed);
        vm.warp(tShip - 1);
        vm.expectRevert(MerchantVault.DeadlineNotReached.selector);
        vault.refundExpired(A);
        mid = vm.snapshotState();
        _ship(A);
        vm.revertToState(mid);
        vm.prank(supplier);
        vault.openDispute(A, PROOF);
        vm.revertToState(mid);
        vm.warp(tShip);
        vm.prank(supplier);
        vm.expectRevert(MerchantVault.DeadlinePassed.selector);
        vault.markShipped(A, PROOF);
        vm.prank(supplier);
        vm.expectRevert(MerchantVault.DeadlinePassed.selector);
        vault.openDispute(A, PROOF);
        vault.refundExpired(A);
        vm.revertToState(snap);

        // inspection
        _to(A, USDC, MerchantVault.OrderState.Shipped);
        vm.warp(tInspect - 1);
        vm.expectRevert(MerchantVault.DeadlineNotReached.selector);
        vault.escalateOverdue(A);
        mid = vm.snapshotState();
        vm.prank(owner);
        vault.acceptReceipt(A);
        vm.revertToState(mid);
        vm.warp(tInspect);
        vm.prank(owner);
        vm.expectRevert(MerchantVault.DeadlinePassed.selector);
        vault.acceptReceipt(A);
        vm.prank(owner);
        vm.expectRevert(MerchantVault.DeadlinePassed.selector);
        vault.openDispute(A, PROOF);
        vault.escalateOverdue(A);
        _is(A, MerchantVault.OrderState.Disputed);
        _money(19 * USDC, USDC); // nothing was paid
    }
}
