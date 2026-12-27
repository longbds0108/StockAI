// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {MerchantVault} from "../src/MerchantVault.sol";
import {MerchantVaultFactory} from "../src/MerchantVaultFactory.sol";

/// @dev Stands for one person in the simulation.
contract Actor {
    function act(address to, bytes calldata data) external {
        (bool ok, bytes memory r) = to.call(data);
        if (!ok) {
            assembly { revert(add(r, 32), mload(r)) }
        }
    }
}

/// @notice Runs the vault with the REAL USDC of Arc Testnet inside one read-only `eth_call` (scripts/simulate-arc.mjs).
///         It is never deployed: the node computes the result and keeps nothing. Local test chains cannot show this,
///         because USDC on Arc is also the network's own coin and moves through code of the Arc node.
contract ArcSmoke {
    IERC20 private constant USDC = IERC20(0x3600000000000000000000000000000000000000);
    uint128 private constant U = 1e6;

    constructor() payable {
        Actor owner = new Actor();
        Actor executor = new Actor();
        Actor resolver = new Actor();
        Actor supplier = new Actor();
        MerchantVaultFactory f = new MerchantVaultFactory(USDC, MerchantVault.Limits(2 * U, 4 * U, 8 * U, 4 * U));
        MerchantVault v = MerchantVault(f.createVault(address(owner), address(executor), address(resolver)));

        require(USDC.transfer(address(owner), 3 * U), "transfer");
        owner.act(address(USDC), abi.encodeCall(IERC20.approve, (address(v), 3 * U)));
        owner.act(address(v), abi.encodeCall(MerchantVault.deposit, (3 * U)));
        owner.act(address(v), abi.encodeCall(MerchantVault.setPolicy, (2 * U, 4 * U, 8 * U, 4 * U)));
        owner.act(address(v), abi.encodeCall(MerchantVault.setSupplier, (address(supplier), true)));

        // one order is delivered and paid, one is disputed and split, one is declined and refunded
        bytes32 paid = keccak256("paid");
        bytes32 split = keccak256("split");
        bytes32 declined = keccak256("declined");
        _fund(v, owner, executor, address(supplier), paid, U);
        _fund(v, owner, executor, address(supplier), split, U / 2);
        _fund(v, owner, executor, address(supplier), declined, U / 4);
        supplier.act(address(v), abi.encodeCall(MerchantVault.rejectOrder, (declined)));
        supplier.act(address(v), abi.encodeCall(MerchantVault.confirmOrder, (paid)));
        supplier.act(address(v), abi.encodeCall(MerchantVault.markShipped, (paid, keccak256("proof"))));
        owner.act(address(v), abi.encodeCall(MerchantVault.acceptReceipt, (paid)));
        supplier.act(address(v), abi.encodeCall(MerchantVault.confirmOrder, (split)));
        supplier.act(address(v), abi.encodeCall(MerchantVault.markShipped, (split, keccak256("proof"))));
        owner.act(address(v), abi.encodeCall(MerchantVault.openDispute, (split, keccak256("evidence"))));
        resolver.act(address(v), abi.encodeCall(MerchantVault.resolveDispute, (split, U / 5, keccak256("why"))));
        owner.act(address(v), abi.encodeCall(MerchantVault.withdrawFree, (U)));

        MerchantVault.Treasury memory t = v.getTreasury();
        bytes memory r = abi.encode(
            USDC.balanceOf(address(supplier)), USDC.balanceOf(address(owner)), t.free, t.locked, t.balance, block.number
        );
        assembly { return(add(r, 32), mload(r)) }
    }

    function _fund(MerchantVault v, Actor owner, Actor executor, address supplier, bytes32 id, uint128 amount) private {
        uint64 t = uint64(block.timestamp);
        owner.act(
            address(v),
            abi.encodeCall(
                MerchantVault.authorizeOrder,
                (id, supplier, amount, keccak256("terms"), t + 1 hours, t + 2 hours, t + 4 hours, t + 8 hours)
            )
        );
        executor.act(address(v), abi.encodeCall(MerchantVault.fundOrder, (id)));
    }
}
