// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Script, console} from "forge-std/Script.sol";
import {IERC20Metadata} from "@openzeppelin/contracts/token/ERC20/extensions/IERC20Metadata.sol";
import {MerchantVault} from "../src/MerchantVault.sol";
import {MerchantVaultFactory} from "../src/MerchantVaultFactory.sol";

/// @notice Deploys the vault factory to Arc Testnet and nothing else. Run it through scripts/deploy-testnet.sh.
///         The chain and the token are fixed here; there is no setting for another network.
contract DeployFactory is Script {
    uint256 internal constant ARC_TESTNET = 5042002;
    address internal constant USDC = 0x3600000000000000000000000000000000000000;

    // ADR-010: the owner alone decides the limits. The contract needs ceilings, so these are above any real amount;
    // it is also the largest number the app can enter
    uint128 internal constant MAX_ORDER = 999_999_999e6;
    uint128 internal constant MAX_DAILY = 999_999_999e6;
    uint128 internal constant MAX_PERIOD = 999_999_999e6;
    uint128 internal constant MAX_LOCKED = 999_999_999e6;

    error WrongChain(uint256 chainId);
    error WrongToken();
    error WrongResult();

    function run() external returns (MerchantVaultFactory factory) {
        if (block.chainid != ARC_TESTNET) revert WrongChain(block.chainid);
        if (
            USDC.code.length == 0 || IERC20Metadata(USDC).decimals() != 6
                || keccak256(bytes(IERC20Metadata(USDC).symbol())) != keccak256("USDC")
        ) {
            revert WrongToken();
        }
        vm.startBroadcast();
        factory = new MerchantVaultFactory(
            IERC20Metadata(USDC), MerchantVault.Limits(MAX_ORDER, MAX_DAILY, MAX_PERIOD, MAX_LOCKED)
        );
        vm.stopBroadcast();
        if (
            address(factory.token()) != USDC || factory.ceilingOrder() != MAX_ORDER
                || factory.ceilingDaily() != MAX_DAILY || factory.ceilingPeriod() != MAX_PERIOD
                || factory.ceilingLocked() != MAX_LOCKED
        ) revert WrongResult();
        console.log("MerchantVaultFactory", address(factory));
    }
}
