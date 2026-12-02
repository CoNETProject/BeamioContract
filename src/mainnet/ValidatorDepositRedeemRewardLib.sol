// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {CoNETIncomePeriodLib} from "../b-unit/CoNETIncomePeriodLib.sol";

import {IGuardianNodesAllocReader} from "./ValidatorDepositRedeemAllocLib.sol";

/**
 * @title ValidatorDepositRedeemRewardLib
 * @notice External library: CL skim reward payout via {settleNodeRewardsGuarded}. Linked from {ValidatorDepositRedeem}
 *         to keep the UUPS implementation within EIP-170.
 */
library ValidatorDepositRedeemRewardLib {
    event NodeRewardSettled(
        uint256 indexed guardianId,
        address indexed beneficiary,
        uint256 amount,
        bytes32 indexed eventKey
    );

    event NodeRewardBeneficiaryMismatch(
        uint256 indexed guardianId,
        bytes32 indexed eventKey,
        address expectedBeneficiary,
        address actualBeneficiary
    );

    function settleNodeRewards(
        mapping(bytes32 => bool) storage consumedRewardEventKey,
        mapping(address => uint256) storage clRewardPaid,
        mapping(address => mapping(uint256 => uint256)) storage beneficiaryClHourly,
        mapping(address => mapping(uint8 => mapping(uint256 => uint256))) storage beneficiaryClPeriod,
        mapping(uint256 => address) storage guardianIdBeneficiary,
        bytes calldata settlementArguments,
        bool guarded
    ) external returns (uint256 batchPaid) {
        uint256[] memory guardianIds;
        uint256[] memory amounts;
        bytes32[] memory eventKeys;
        address[] memory expectedBeneficiaries;
        if (guarded) {
            (guardianIds, amounts, eventKeys, expectedBeneficiaries) =
                abi.decode(settlementArguments, (uint256[], uint256[], bytes32[], address[]));
        } else {
            (guardianIds, amounts, eventKeys) = abi.decode(settlementArguments, (uint256[], uint256[], bytes32[]));
        }
        uint256 n = guardianIds.length;
        require(n > 0, "ValidatorRedeem: empty");
        require(
            amounts.length == n && eventKeys.length == n && (!guarded || expectedBeneficiaries.length == n),
            "ValidatorRedeem: length mismatch"
        );

        for (uint256 i = 0; i < n; i++) {
            bytes32 key = eventKeys[i];
            require(key != bytes32(0), "ValidatorRedeem: zero eventKey");
            if (consumedRewardEventKey[key]) continue;

            uint256 guardianId = guardianIds[i];
            address beneficiary = guardianIdBeneficiary[guardianId];
            if (guarded) {
                address expectedBeneficiary = expectedBeneficiaries[i];
                require(expectedBeneficiary != address(0), "ValidatorRedeem: zero expected beneficiary");
                if (beneficiary != expectedBeneficiary) {
                    emit NodeRewardBeneficiaryMismatch(guardianId, key, expectedBeneficiary, beneficiary);
                    continue;
                }
            }

            uint256 amount = amounts[i];
            if (amount == 0) {
                consumedRewardEventKey[key] = true;
                continue;
            }

            require(beneficiary != address(0), "ValidatorRedeem: no beneficiary");

            require(address(this).balance >= amount, "ValidatorRedeem: insufficient balance");

            consumedRewardEventKey[key] = true;
            clRewardPaid[beneficiary] += amount;
            CoNETIncomePeriodLib.accumulate(
                beneficiaryClHourly[beneficiary], beneficiaryClPeriod[beneficiary], block.timestamp, amount
            );
            batchPaid += amount;

            (bool ok, ) = payable(beneficiary).call{value: amount}("");
            require(ok, "ValidatorRedeem: native transfer failed");
            emit NodeRewardSettled(guardianId, beneficiary, amount, key);
        }
    }
    /// @dev Kept in the linked library to leave room for the guarded entry in the VDR runtime.
    function getReferrerRewardNodes(uint256[] storage ids, address guardianNodesAddress)
        external
        view
        returns (uint256[] memory guardianNodeIds, address[] memory nodeWallets, string[] memory depinNodeIps)
    {
        IGuardianNodesAllocReader guardianNodes = IGuardianNodesAllocReader(guardianNodesAddress);
        uint256 n = ids.length;
        guardianNodeIds = new uint256[](n);
        nodeWallets = new address[](n);
        depinNodeIps = new string[](n);
        for (uint256 i = 0; i < n; i++) {
            uint256 nodeId = ids[i];
            guardianNodeIds[i] = nodeId;
            if (guardianNodesAddress == address(0)) continue;
            string memory ip = guardianNodes.id2ip(nodeId);
            depinNodeIps[i] = ip;
            address w = guardianNodes.idOwner(nodeId);
            if (w == address(0) && bytes(ip).length != 0) {
                w = guardianNodes.ipaddress2owner(ip);
            }
            nodeWallets[i] = w;
        }
    }
}
