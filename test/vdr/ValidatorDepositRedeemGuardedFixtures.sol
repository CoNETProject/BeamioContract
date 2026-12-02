// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {ValidatorDepositRedeem} from "../../src/mainnet/ValidatorDepositRedeem.sol";
import {ERC1967Proxy} from "@openzeppelin/contracts/proxy/ERC1967/ERC1967Proxy.sol";

/// @dev Isolated Guardian reader and referrer extension for creating real VDR allocations.
contract GuardedVdrFixture {
    function id2ip(uint256 id) external pure returns (string memory) {
        if (id == 1) return "192.0.2.1";
        if (id == 2) return "192.0.2.2";
        if (id == 3) return "192.0.2.3";
        return "";
    }

    function idOwner(uint256 id) external pure returns (address) {
        if (id == 2) return address(0);
        return address(uint160(100 + id));
    }

    function ipaddressExisting(string calldata) external pure returns (bool) {
        return true;
    }

    function ipaddress2owner(string calldata) external pure returns (address) {
        return address(102);
    }

    function referrerReferralNodeTotal(address) external pure returns (uint256) {
        return 0;
    }

    function allocate(ValidatorDepositRedeem vdr, address beneficiary) external {
        vdr.grantReferrerRewardNodes(beneficiary, 1);
    }
}

/// @dev A receiver whose payment must revert the entire batch under the existing transfer-failure policy.
contract GuardedVdrRejectNative {
    receive() external payable {
        revert();
    }
}

/// @dev The same wallet is granted redeem-admin by the test so the nested check reaches the native lock.
contract GuardedVdrReenterNative {
    bool public reentryRejected;

    receive() external payable {
        ValidatorDepositRedeem vdr = ValidatorDepositRedeem(payable(msg.sender));
        uint256[] memory ids = new uint256[](1);
        uint256[] memory amounts = new uint256[](1);
        bytes32[] memory keys = new bytes32[](1);
        address[] memory beneficiaries = new address[](1);
        ids[0] = 3;
        amounts[0] = 1;
        keys[0] = keccak256("nested guarded");
        beneficiaries[0] = address(this);
        try vdr.settleNodeRewardsGuarded(ids, amounts, keys, beneficiaries) {
            revert("nested payout succeeded");
        } catch {
            reentryRejected = true;
        }
    }
}
