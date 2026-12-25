// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Test} from "forge-std/Test.sol";
import {DeployFactory} from "../../script/DeployFactory.s.sol";
import {MerchantVault} from "../../src/MerchantVault.sol";
import {MerchantVaultFactory} from "../../src/MerchantVaultFactory.sol";
import {MockUSDC6} from "../mocks/Tokens.sol";

contract DeployTest is Test {
    address internal constant USDC = 0x3600000000000000000000000000000000000000;

    function test_onlyArcTestnetWithTheRealToken() public {
        DeployFactory deploy = new DeployFactory();
        vm.expectRevert(abi.encodeWithSelector(DeployFactory.WrongChain.selector, uint256(31337)));
        deploy.run();
        vm.chainId(5042002);
        vm.expectRevert(DeployFactory.WrongToken.selector);
        deploy.run();

        vm.etch(USDC, address(new MockUSDC6()).code);
        vm.mockCall(USDC, abi.encodeWithSignature("symbol()"), abi.encode("USDC"));
        MerchantVaultFactory factory = deploy.run();
        assertEq(address(factory.token()), USDC);
        MerchantVault vault =
            MerchantVault(factory.createVault(makeAddr("owner"), makeAddr("executor"), makeAddr("resolver")));
        assertTrue(factory.isVault(address(vault)));
        assertEq(vault.ceilingOrder(), 2e6);
        assertEq(vault.ceilingDaily(), 4e6);
        assertEq(vault.ceilingPeriod(), 8e6);
        assertEq(vault.ceilingLocked(), 4e6);
    }
}
