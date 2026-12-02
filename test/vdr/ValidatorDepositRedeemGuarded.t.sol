// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {ERC1967Proxy} from "@openzeppelin/contracts/proxy/ERC1967/ERC1967Proxy.sol";
import {ValidatorDepositRedeem} from "../../src/mainnet/ValidatorDepositRedeem.sol";
import {GuardedVdrFixture, GuardedVdrReenterNative, GuardedVdrRejectNative}
    from "./ValidatorDepositRedeemGuardedFixtures.sol";

interface GuardedVdrVm {
    struct Log {
        bytes32[] topics;
        bytes data;
        address emitter;
    }

    function deal(address account, uint256 balance) external;
    function expectRevert() external;
    function load(address account, bytes32 slot) external view returns (bytes32);
    function prank(address caller) external;
    function recordLogs() external;
    function getRecordedLogs() external returns (Log[] memory);
}

contract ValidatorDepositRedeemGuardedTest {
    event log_named_bytes32(string name, bytes32 value);
    event log_named_uint(string name, uint256 value);

    GuardedVdrVm private constant VM = GuardedVdrVm(address(uint160(uint256(keccak256("hevm cheat code")))));
    address private constant INVESTOR = address(0xA11CE);
    address private constant REPLACEMENT = address(0xB0B);
    address private constant PROJECT = address(0xCA11);
    address private constant UNAUTHORIZED = address(0xBAD);
    bytes32 private constant KEY_A = keccak256("CL event A");
    bytes32 private constant KEY_B = keccak256("CL event B");
    bytes32 private constant NESTED_KEY = keccak256("nested guarded");
    uint256 private constant AMOUNT = 0.04 ether;
    uint256 private constant CL_REWARD_PAID_SLOT = 34;
    bytes32 private constant MISMATCH_TOPIC =
        keccak256("NodeRewardBeneficiaryMismatch(uint256,bytes32,address,address)");
    bytes32 private constant SETTLED_TOPIC = keccak256("NodeRewardSettled(uint256,address,uint256,bytes32)");

    ValidatorDepositRedeem private vdr;
    ValidatorDepositRedeem private implementation;
    GuardedVdrFixture private guardian;
    uint256[] private guardianIds;
    uint256[] private amounts;
    bytes32[] private eventKeys;
    address[] private expectedBeneficiaries;

    function setUp() public {
        implementation = new ValidatorDepositRedeem(address(0));
        guardian = new GuardedVdrFixture();
        ERC1967Proxy proxy = new ERC1967Proxy(
            address(implementation),
            abi.encodeCall(
                ValidatorDepositRedeem.initialize,
                (address(this), address(this), address(0), address(0), address(guardian), 1)
            )
        );
        vdr = ValidatorDepositRedeem(payable(address(proxy)));
        vdr.setReferrerExtension(address(guardian));
        guardian.allocate(vdr, INVESTOR);
        guardian.allocate(vdr, PROJECT);
        VM.deal(address(vdr), 1 ether);

        guardianIds = [uint256(1), uint256(2)];
        amounts = [AMOUNT, AMOUNT];
        eventKeys = [KEY_A, KEY_B];
        expectedBeneficiaries = [INVESTOR, PROJECT];
    }

    function testChangedRowDoesNotPayOrConsumeAndSiblingSettles() public {
        _changeFirstBeneficiary(REPLACEMENT);
        VM.recordLogs();
        _settle();

        GuardedVdrVm.Log[] memory logs = VM.getRecordedLogs();
        require(logs.length == 2, "one mismatch and one payout");
        require(logs[0].emitter == address(vdr) && logs[0].topics[0] == MISMATCH_TOPIC, "mismatch emitter/topic");
        require(logs[0].topics[1] == bytes32(uint256(1)) && logs[0].topics[2] == KEY_A, "wrong rejected row");
        (address expected, address actual) = abi.decode(logs[0].data, (address, address));
        require(expected == INVESTOR && actual == REPLACEMENT, "mismatch parties");
        require(logs[1].emitter == address(vdr) && logs[1].topics[0] == SETTLED_TOPIC, "settled emitter/topic");
        require(logs[1].topics[3] == KEY_B && abi.decode(logs[1].data, (uint256)) == AMOUNT, "wrong settled row");
        require(INVESTOR.balance == 0 && REPLACEMENT.balance == 0 && PROJECT.balance == AMOUNT, "payout deltas");
        require(!vdr.consumedRewardEventKey(KEY_A) && vdr.consumedRewardEventKey(KEY_B), "key status");
        require(_clRewardPaid(REPLACEMENT) == 0 && _clRewardPaid(PROJECT) == AMOUNT, "beneficiary accounting");
        require(vdr.totalRewardPaid() == AMOUNT && address(vdr).balance == 1 ether - AMOUNT, "batch accounting");

        _settle();
        require(PROJECT.balance == AMOUNT && !vdr.consumedRewardEventKey(KEY_A), "exact replay");
        // A fresh authorized request may carry the corrected expectation for an unconsumed key.
        expectedBeneficiaries[0] = REPLACEMENT;
        _settle();
        require(REPLACEMENT.balance == AMOUNT && PROJECT.balance == AMOUNT, "corrected request and dedup");
        require(vdr.consumedRewardEventKey(KEY_A) && vdr.totalRewardPaid() == 2 * AMOUNT, "corrected key");
    }

    function testMissingCurrentBeneficiarySkipsOnlyThatRow() public {
        guardianIds[0] = 77;
        _settle();
        require(INVESTOR.balance == 0 && PROJECT.balance == AMOUNT, "missing beneficiary payout");
        require(!vdr.consumedRewardEventKey(KEY_A) && vdr.consumedRewardEventKey(KEY_B), "missing beneficiary keys");
    }

    function testExpectedArrayLengthCannotDisableGuard() public {
        expectedBeneficiaries.pop();
        VM.expectRevert();
        _settle();
        expectedBeneficiaries.pop();
        VM.expectRevert();
        _settle();
        require(vdr.totalRewardPaid() == 0 && !vdr.consumedRewardEventKey(KEY_A), "malformed array mutated");
    }

    function testZeroExpectedAndZeroEventKeyRevert() public {
        expectedBeneficiaries[1] = address(0);
        VM.expectRevert();
        _settle();
        expectedBeneficiaries[1] = PROJECT;
        eventKeys[1] = bytes32(0);
        VM.expectRevert();
        _settle();
        require(INVESTOR.balance == 0 && !vdr.consumedRewardEventKey(KEY_A), "malformed row committed sibling");
    }

    function testZeroAmountWithMismatchDoesNotConsumeEventKey() public {
        amounts[0] = 0;
        amounts[1] = 0;
        _changeFirstBeneficiary(REPLACEMENT);
        _settle();
        require(!vdr.consumedRewardEventKey(KEY_A), "mismatch consumed zero payout");
        require(vdr.consumedRewardEventKey(KEY_B) && vdr.totalRewardPaid() == 0, "matching zero-row semantics");
    }

    function testUnauthorizedCannotUseEitherEntry() public {
        // Convert the storage arrays to calldata before setting the one-call prank.
        uint256[] memory ids = guardianIds;
        uint256[] memory values = amounts;
        bytes32[] memory keys = eventKeys;
        address[] memory expected = expectedBeneficiaries;
        VM.expectRevert();
        VM.prank(UNAUTHORIZED);
        vdr.settleNodeRewardsGuarded(ids, values, keys, expected);
        VM.expectRevert();
        VM.prank(UNAUTHORIZED);
        vdr.settleNodeRewards(ids, values, keys);
        require(vdr.totalRewardPaid() == 0 && !vdr.consumedRewardEventKey(KEY_A), "unauthorized settled");
    }

    function testNativeTransferFailureRollsBackPaidSibling() public {
        GuardedVdrRejectNative failing = new GuardedVdrRejectNative();
        guardian.allocate(vdr, address(failing));
        guardianIds[1] = 3;
        expectedBeneficiaries[1] = address(failing);
        VM.expectRevert();
        _settle();
        require(INVESTOR.balance == 0 && address(vdr).balance == 1 ether, "sibling transfer survived revert");
        require(!vdr.consumedRewardEventKey(KEY_A) && !vdr.consumedRewardEventKey(KEY_B), "reverted keys");
        require(_clRewardPaid(INVESTOR) == 0 && vdr.totalRewardPaid() == 0, "reverted accounting");
    }

    function testInsufficientBalanceStillRollsBackPaidSibling() public {
        VM.deal(address(vdr), AMOUNT);
        VM.expectRevert();
        _settle();
        require(INVESTOR.balance == 0 && address(vdr).balance == AMOUNT, "partial transfer on insufficient balance");
        require(!vdr.consumedRewardEventKey(KEY_A) && vdr.totalRewardPaid() == 0, "partial accounting");
    }

    function testRedeemAdminCallbackCannotReenterNativePayout() public {
        GuardedVdrReenterNative receiver = new GuardedVdrReenterNative();
        guardian.allocate(vdr, address(receiver));
        vdr.addRedeemAdmin(address(receiver));
        guardianIds[1] = 3;
        expectedBeneficiaries[1] = address(receiver);
        _settle();
        require(receiver.reentryRejected() && address(receiver).balance == AMOUNT, "reentrant redemption");
        require(!vdr.consumedRewardEventKey(NESTED_KEY), "nested reward consumed its key");
        require(vdr.totalRewardPaid() == 2 * AMOUNT, "outer job incorrect");
    }

    function testLegacySharesReplayProtectionWithGuarded() public {
        uint256[] memory firstId = new uint256[](1);
        uint256[] memory firstAmount = new uint256[](1);
        bytes32[] memory firstKey = new bytes32[](1);
        firstId[0] = 1;
        firstAmount[0] = AMOUNT;
        firstKey[0] = KEY_A;
        vdr.settleNodeRewards(firstId, firstAmount, firstKey);
        _settle();
        require(INVESTOR.balance == AMOUNT && PROJECT.balance == AMOUNT, "cross-entry replay");
        require(vdr.totalRewardPaid() == 2 * AMOUNT, "legacy accounting");
    }

    function testReferrerReadStillReturnsDirectOwnerAndIpFallback() public view {
        (uint256[] memory ids, address[] memory wallets, string[] memory ips) = vdr.getReferrerRewardNodes(INVESTOR);
        require(ids.length == 1 && ids[0] == 1 && wallets[0] == address(101), "direct Guardian data");
        require(keccak256(bytes(ips[0])) == keccak256("192.0.2.1"), "first IP");
        (ids, wallets, ips) = vdr.getReferrerRewardNodes(PROJECT);
        require(ids.length == 1 && ids[0] == 2 && wallets[0] == address(102), "Guardian fallback");
        require(keccak256(bytes(ips[0])) == keccak256("192.0.2.2"), "second IP");
        (ids, wallets, ips) = vdr.getReferrerRewardNodes(UNAUTHORIZED);
        require(ids.length == 0 && wallets.length == 0 && ips.length == 0, "empty referrer");
    }

    function testRealLinkedImplementationFitsEip170() public {
        uint256 runtimeLength = address(implementation).code.length;
        require(runtimeLength > 0 && runtimeLength <= 24_576, "EIP-170 size");
        emit log_named_uint("implementation runtime bytes", runtimeLength);
        emit log_named_bytes32("local linked implementation runtime SHA256", sha256(address(implementation).code));
    }

    function _changeFirstBeneficiary(address replacement) private {
        uint256[] memory ids = new uint256[](1);
        ids[0] = 1;
        vdr.adminTransferGuardianIds(INVESTOR, replacement, ids);
        require(vdr.guardianIdBeneficiary(1) == replacement, "real transfer did not change the Guardian");
    }

    function _clRewardPaid(address beneficiary) private view returns (uint256) {
        return uint256(VM.load(address(vdr), keccak256(abi.encode(beneficiary, CL_REWARD_PAID_SLOT))));
    }

    function _settle() private {
        vdr.settleNodeRewardsGuarded(guardianIds, amounts, eventKeys, expectedBeneficiaries);
    }
}
