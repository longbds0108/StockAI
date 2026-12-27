// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {CommonBase} from "forge-std/Base.sol";
import {StdCheats} from "forge-std/StdCheats.sol";
import {StdUtils} from "forge-std/StdUtils.sol";
import {VaultBase} from "../VaultBase.sol";
import {BadToken} from "../mocks/Tokens.sol";
import {MerchantVault} from "../../src/MerchantVault.sol";

/// @dev Random people do random things at random times. Books are kept beside the vault and compared.
contract Handler is CommonBase, StdCheats, StdUtils {
    MerchantVault public vault;
    BadToken public token;
    address[5] public actors; // owner, executor, resolver, two suppliers
    bytes32[] public ids;
    uint256 public deposited;
    uint256 public withdrawn;
    uint256 public surplus;
    mapping(bytes32 => uint256) public endings;
    mapping(uint256 => uint256) public fundedInDay;
    mapping(uint256 => uint256) public fundedInPeriod;
    mapping(bytes32 => uint256) public calls;
    bool public executorMovedMoney;

    constructor(MerchantVault v, BadToken t, address[5] memory a) {
        (vault, token, actors) = (v, t, a);
    }

    function count() external view returns (uint256) {
        return ids.length;
    }

    function _final(MerchantVault.OrderState s) private pure returns (bool) {
        return s >= MerchantVault.OrderState.Settled;
    }

    /// @dev calls the vault and records whether an order reached a final state
    function _do(bytes32 name, address who, bytes32 id, bytes memory data) private returns (bool ok) {
        bool before = _final(vault.getOrder(id).state);
        vm.prank(who);
        (ok,) = address(vault).call(data);
        if (!ok) return false;
        calls[name]++;
        bool afterwards = _final(vault.getOrder(id).state);
        if (afterwards) endings[id]++;
        // a final order accepts no further call at all
        if (before) endings[id] += 100;
    }

    function _id(uint256 seed) private view returns (bytes32) {
        return ids.length == 0 ? bytes32(uint256(1)) : ids[seed % ids.length];
    }

    function _who(uint256 seed) private view returns (address) {
        return actors[seed % 5];
    }

    function deposit(uint256 amount) external {
        amount = bound(amount, 1, 5e6);
        token.mint(actors[0], amount);
        vm.prank(actors[0]);
        vault.deposit(amount);
        deposited += amount;
    }

    function withdraw(uint256 amount) external {
        amount = bound(amount, 1, 3e6);
        vm.prank(actors[0]);
        try vault.withdrawFree(amount) {
            withdrawn += amount;
        } catch {}
    }

    function sendDirectly(uint256 amount) external {
        amount = bound(amount, 1, 1e6);
        token.mint(address(vault), amount);
        surplus += amount;
    }

    function authorize(uint256 amount, uint256 s, uint64 step) external {
        step = uint64(bound(step, 1 hours, 20 days));
        amount = bound(amount, 1, 2e6);
        bytes32 id = keccak256(abi.encode(ids.length, "id"));
        uint64 n = uint64(block.timestamp);
        vm.prank(actors[0]);
        try vault.authorizeOrder(
            id, actors[3 + s % 2], uint128(amount), id, n + step, n + 2 * step, n + 3 * step, n + 4 * step
        ) {
            ids.push(id);
            calls["authorize"]++;
        } catch {}
    }

    function fund(uint256 seed, uint256 who) external {
        bytes32 id = _id(seed);
        uint256 all = vault.freeBalance() + vault.lockedBalance();
        uint256 held = token.balanceOf(address(vault));
        address caller = who % 8 == 0 ? _who(who / 8) : vault.executor();
        if (!_do("fund", caller, id, abi.encodeCall(vault.fundOrder, (id)))) return;
        uint256 amount = vault.getOrder(id).amount;
        fundedInDay[block.timestamp / 1 days] += amount;
        fundedInPeriod[block.timestamp / 30 days] += amount;
        if (all != vault.freeBalance() + vault.lockedBalance() || held != token.balanceOf(address(vault))) {
            executorMovedMoney = true;
        }
    }

    function supplierActs(uint256 seed, uint256 what) external {
        bytes32 id = _id(seed);
        address s = vault.getOrder(id).supplier;
        what %= 8;
        if (what < 4) _do("confirm", s, id, abi.encodeCall(vault.confirmOrder, (id)));
        else if (what < 7) _do("ship", s, id, abi.encodeCall(vault.markShipped, (id, id)));
        else _do("reject", s, id, abi.encodeCall(vault.rejectOrder, (id)));
    }

    function accept(uint256 seed) external {
        bytes32 id = _id(seed);
        _do("accept", actors[0], id, abi.encodeCall(vault.acceptReceipt, (id)));
    }

    function dispute(uint256 seed, uint256 who) external {
        bytes32 id = _id(seed);
        _do("dispute", _who(who), id, abi.encodeCall(vault.openDispute, (id, id)));
    }

    function resolve(uint256 seed, uint128 share) external {
        bytes32 id = _id(seed);
        share = uint128(bound(share, 0, uint256(vault.getOrder(id).amount) + 1));
        _do("resolve", actors[2], id, abi.encodeCall(vault.resolveDispute, (id, share, id)));
    }

    function agree(uint256 seed, uint256 who, uint128 share) external {
        bytes32 id = _id(seed);
        MerchantVault.Order memory o = vault.getOrder(id);
        uint64 expiry = uint64(block.timestamp + 1 hours);
        if (o.state == MerchantVault.OrderState.Disputed) {
            share = uint128(bound(share, 0, o.amount));
            _do("proposeSettlement", actors[0], id, abi.encodeCall(vault.proposeSettlement, (id, share, expiry)));
            uint64 n = vault.getProposal(id).nonce;
            _do("acceptSettlement", o.supplier, id, abi.encodeCall(vault.acceptSettlement, (id, n, share)));
        } else {
            (address a, address b) = who % 2 == 0 ? (actors[0], o.supplier) : (o.supplier, actors[0]);
            _do("proposeCancel", a, id, abi.encodeCall(vault.proposeCancel, (id, expiry)));
            uint64 n = vault.getProposal(id).nonce;
            if (who % 3 == 0) _do("acceptCancel", b, id, abi.encodeCall(vault.acceptCancel, (id, n)));
        }
    }

    function timeouts(uint256 seed) external {
        bytes32 id = _id(seed);
        _do("refundExpired", address(this), id, abi.encodeCall(vault.refundExpired, (id)));
        _do("escalate", address(this), id, abi.encodeCall(vault.escalateOverdue, (id)));
        _do("revoke", address(this), id, abi.encodeCall(vault.revokeOrder, (id)));
    }

    function policy(uint256 what, uint256 s, uint128 cap) external {
        what %= 12;
        vm.startPrank(actors[0]);
        if (what == 0) {
            try vault.freezeNew() {} catch {}
        } else if (what < 4) {
            try vault.unfreezeNew() {} catch {}
        } else if (what == 4) {
            vault.setSupplier(actors[3 + s % 2], false);
        } else if (what < 8) {
            vault.setSupplier(actors[3 + s % 2], true);
        } else if (what == 8) {
            cap = uint128(bound(cap, 1, 2e6));
            vault.setPolicy(cap, 2 * cap, 4 * cap, 2 * cap);
        } else {
            vault.setPolicy(2e6, 4e6, 8e6, 4e6);
        }
        vm.stopPrank();
    }

    function wait_(uint256 by) external {
        vm.warp(block.timestamp + bound(by, 1, 3 days));
    }
}

contract VaultInvariantTest is VaultBase {
    Handler internal h;
    address internal supplier2 = makeAddr("supplier2");

    function setUp() public override {
        super.setUp();
        vm.prank(owner);
        vault.setSupplier(supplier2, true);
        h = new Handler(vault, token, [owner, executor, resolver, supplier, supplier2]);
        targetContract(address(h));
    }

    function invariant_books() public view {
        uint256 locked;
        uint256 released;
        for (uint256 i; i < h.count(); i++) {
            bytes32 id = h.ids(i);
            MerchantVault.Order memory o = vault.getOrder(id);
            bool open = o.state >= MerchantVault.OrderState.Funded && o.state <= MerchantVault.OrderState.Disputed;
            bool closed =
                o.state >= MerchantVault.OrderState.Settled && o.state <= MerchantVault.OrderState.PartiallySettled;
            if (open) locked += o.amount;
            released += o.released;
            // released + refunded is the whole amount at the end and nothing before
            assertEq(uint256(o.released) + o.refunded, closed ? o.amount : 0, "split");
            assertLe(h.endings(id), 1, "one ending");
        }
        assertEq(vault.lockedBalance(), locked, "locked = open orders");
        // money leaves to the owner and to the suppliers of orders, nowhere else
        assertEq(token.balanceOf(supplier) + token.balanceOf(supplier2), released, "suppliers");
        assertEq(token.balanceOf(owner), 80 * USDC + h.withdrawn(), "owner");
        assertEq(vault.freeBalance() + locked, 20 * USDC + h.deposited() - h.withdrawn() - released, "vault books");
        assertEq(
            token.balanceOf(address(vault)), vault.freeBalance() + locked + h.surplus(), "solvent, surplus not credited"
        );
        assertEq(token.balanceOf(executor) + token.balanceOf(resolver), 0, "no money to service roles");
        assertFalse(h.executorMovedMoney(), "executor only moves free to locked");
    }

    function invariant_budgets() public view {
        MerchantVault.Treasury memory t = vault.getTreasury();
        assertEq(t.spentToday, h.fundedInDay(t.day), "day counter never falls");
        assertEq(t.spentPeriod, h.fundedInPeriod(t.period), "period counter never falls");
        assertLe(t.spentToday, 4 * USDC);
        assertLe(t.spentPeriod, 8 * USDC);
        assertLe(t.locked, 4 * USDC);
    }

    /// @dev every open order except a disputed one can be ended by anyone after its deadlines
    function invariant_nothingIsStuckExceptADispute() public {
        uint256 snap = vm.snapshotState();
        vm.warp(block.timestamp + 91 days);
        for (uint256 i; i < h.count(); i++) {
            bytes32 id = h.ids(i);
            MerchantVault.OrderState s = _state(id);
            if (s == MerchantVault.OrderState.Funded || s == MerchantVault.OrderState.Confirmed) {
                vault.refundExpired(id);
            } else if (s == MerchantVault.OrderState.Shipped) {
                vault.escalateOverdue(id);
            }
            s = _state(id);
            assertTrue(s < MerchantVault.OrderState.Funded || s >= MerchantVault.OrderState.Disputed);
        }
        vm.revertToState(snap);
    }
}
