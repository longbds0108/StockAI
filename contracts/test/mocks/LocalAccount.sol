// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

/// Stand-ins for the owner's smart wallet and the ERC-4337 entry point on a local chain. Tests only: no signature is
/// checked, anybody may call them. They reproduce the two facts the server's checks depend on: the wallet is a contract
/// that calls the vault, and a bundled transaction can succeed while the operation inside it failed.
contract LocalAccount {
    struct Call {
        address to;
        bytes data;
    }

    function execute(Call[] calldata calls) external {
        for (uint256 i; i < calls.length; ++i) {
            (bool ok, bytes memory why) = calls[i].to.call(calls[i].data);
            if (!ok) {
                assembly {
                    revert(add(why, 32), mload(why))
                }
            }
        }
    }
}

contract LocalEntryPoint {
    event UserOperationEvent(
        bytes32 indexed userOpHash,
        address indexed sender,
        address indexed paymaster,
        uint256 nonce,
        bool success,
        uint256 actualGasCost,
        uint256 actualGasUsed
    );

    function handle(LocalAccount account, LocalAccount.Call[] calldata calls, bytes32 userOpHash) external {
        bool ok;
        try account.execute(calls) {
            ok = true;
        } catch {}
        emit UserOperationEvent(userOpHash, address(account), address(0), 0, ok, 1e12, 1);
    }
}

/// Stands in for Circle's owner plugin: answers who can act for a wallet. Tests only.
contract LocalOwnerPlugin {
    struct OwnerData {
        uint256 weight;
        uint8 credType;
        address addr;
        uint256 publicKeyX;
        uint256 publicKeyY;
    }

    struct OwnershipMetadata {
        uint256 numOwners;
        uint256 thresholdWeight;
        uint256 totalWeight;
    }

    mapping(address => OwnerData[]) private _owners;

    function addOwner(address account, address addr, uint256 x, uint256 y) external {
        _owners[account].push(OwnerData(1, addr == address(0) ? 0 : 1, addr, x, y));
    }

    function ownershipInfoOf(address account)
        external
        view
        returns (bytes30[] memory ids, OwnerData[] memory owners, OwnershipMetadata memory meta)
    {
        owners = _owners[account];
        ids = new bytes30[](owners.length);
        meta = OwnershipMetadata(owners.length, 1, owners.length);
    }
}
