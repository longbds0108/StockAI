// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {MerchantVault} from "./MerchantVault.sol";

/// @title MerchantVaultFactory
/// @notice Creates vaults and remembers them. Holds no money and has no right in any vault. Anybody may call it, so an
///         application must compare owner, executor and resolver of a vault with the ones it expects.
contract MerchantVaultFactory {
    IERC20 public immutable token;
    uint128 public immutable ceilingOrder;
    uint128 public immutable ceilingDaily;
    uint128 public immutable ceilingPeriod;
    uint128 public immutable ceilingLocked;

    mapping(address vault => bool) public isVault;

    event VaultCreated(address indexed owner, address indexed vault, address executor, address resolver);

    constructor(IERC20 token_, MerchantVault.Limits memory ceilings) {
        token = token_;
        ceilingOrder = ceilings.maxOrder;
        ceilingDaily = ceilings.maxDaily;
        ceilingPeriod = ceilings.maxPeriod;
        ceilingLocked = ceilings.maxLocked;
    }

    function createVault(address owner, address executor, address resolver) external returns (address vault) {
        vault = address(
            new MerchantVault(
                token,
                owner,
                executor,
                resolver,
                MerchantVault.Limits(ceilingOrder, ceilingDaily, ceilingPeriod, ceilingLocked)
            )
        );
        isVault[vault] = true;
        emit VaultCreated(owner, vault, executor, resolver);
    }
}
