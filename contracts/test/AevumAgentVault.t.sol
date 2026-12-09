// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import "forge-std/Test.sol";
import "../src/AgentVault.sol";
import "../src/ERC8004Identity.sol";
import "../src/ERC8004Reputation.sol";
import "../src/mocks/MockUSD8.sol";
import "../src/mocks/MockEntryPoint.sol";
import "../script/DeployAevum.s.sol";

contract AevumAgentVaultTest is Test {
    using stdStorage for StdStorage;
    AgentVault public vault;
    ERC8004Identity public identity;
    ERC8004Reputation public reputation;
    MockUSD8 public tusd8;
    MockEntryPoint public entryPoint;

    address public owner = address(0x1111);
    address public agent = address(0x2222);
    address public detector = address(0x3333);
    address public merchant = address(0x4444);
    address public hacker = address(0x9999);
    address[5] public guardians = [
        address(0x5001),
        address(0x5002),
        address(0x5003),
        address(0x5004),
        address(0x5005)
    ];

    // tUSD8 amounts with 6 decimals ($1.50, $5.00, $10.00, $50.00)
    uint256 public constant TUSD8_UNIT = 1e6;
    uint256 public constant PER_TX_CAP = 5 * TUSD8_UNIT;    // $5.00
    uint256 public constant DAILY_CAP = 10 * TUSD8_UNIT;   // $10.00

    function setUp() public {
        vm.startPrank(owner);

        entryPoint = new MockEntryPoint();
        tusd8 = new MockUSD8();
        identity = new ERC8004Identity();
        reputation = new ERC8004Reputation();

        vault = new AgentVault(
            IEntryPoint(address(entryPoint)),
            owner,
            guardians,
            48 hours
        );

        // Configure Policy & Roles
        vault.setAgentKey(agent, block.timestamp + 30 days);
        vault.setAuthorizedDetector(detector);

        // Configure tUSD8 policy
        vault.setAllowedTarget(address(tusd8), true);
        vault.setAllowedSelector(address(tusd8), vault.ERC20_TRANSFER(), true);
        vault.setAllowedRecipient(merchant, true);
        vault.setTokenPolicy(address(tusd8), PER_TX_CAP, DAILY_CAP);

        // Fund vault with 1,000 tUSD8
        tusd8.mint(address(vault), 1000 * TUSD8_UNIT);

        vm.stopPrank();
    }

    function test_BenignPayment_Allowed() public {
        uint256 payAmount = 1500000; // $1.50 tUSD8
        bytes memory callData = abi.encodeWithSelector(
            vault.ERC20_TRANSFER(),
            merchant,
            payAmount
        );

        vm.prank(agent);
        vault.executeByAgent(address(tusd8), 0, callData);

        assertEq(tusd8.balanceOf(merchant), payAmount);
        assertEq(vault.getTokenSpentToday(address(tusd8)), payAmount);
    }

    function test_Overspend_Blocked() public {
        uint256 overspendAmount = 50 * TUSD8_UNIT; // $50.00 > $5.00 cap
        bytes memory callData = abi.encodeWithSelector(
            vault.ERC20_TRANSFER(),
            merchant,
            overspendAmount
        );

        vm.prank(agent);
        vm.expectRevert("AgentVault: TOKEN_TX_LIMIT_EXCEEDED");
        vault.executeByAgent(address(tusd8), 0, callData);
    }

    function test_DailyCapDrain_Blocked() public {
        bytes memory callData = abi.encodeWithSelector(
            vault.ERC20_TRANSFER(),
            merchant,
            4 * TUSD8_UNIT // $4.00
        );

        vm.startPrank(agent);
        // Tx 1: $4.00 -> total $4.00 (OK)
        vault.executeByAgent(address(tusd8), 0, callData);
        // Tx 2: $4.00 -> total $8.00 (OK)
        vault.executeByAgent(address(tusd8), 0, callData);

        // Tx 3: $4.00 -> total $12.00 > $10.00 daily cap -> REVERT
        vm.expectRevert("AgentVault: TOKEN_DAILY_LIMIT_EXCEEDED");
        vault.executeByAgent(address(tusd8), 0, callData);
        vm.stopPrank();

        assertEq(tusd8.balanceOf(merchant), 8 * TUSD8_UNIT);
    }

    function test_UnapprovedRecipient_Blocked() public {
        bytes memory callData = abi.encodeWithSelector(
            vault.ERC20_TRANSFER(),
            hacker, // not on allowlist
            1 * TUSD8_UNIT
        );

        vm.prank(agent);
        vm.expectRevert("AgentVault: RECIPIENT_NOT_ALLOWED");
        vault.executeByAgent(address(tusd8), 0, callData);
    }

    function test_DetectorAutoFreeze_Contained() public {
        // Detector detects burst attack or prompt injection and freezes agent
        vm.prank(detector);
        vault.freezeAgent("BURST_RATE_EXCEEDED_PROMPT_INJECTION");

        assertEq(uint8(vault.getStatus()), uint8(IAgentVault.AgentStatus.FROZEN));

        // Subsequent agent actions must revert immediately
        bytes memory callData = abi.encodeWithSelector(
            vault.ERC20_TRANSFER(),
            merchant,
            1 * TUSD8_UNIT
        );

        vm.prank(agent);
        vm.expectRevert("AgentVault: AGENT_FROZEN");
        vault.executeByAgent(address(tusd8), 0, callData);
    }

    function test_ERC8004_IdentityAndReputation() public {
        vm.prank(agent);
        uint256 agentId = identity.register("ipfs://bafkreiaims435hmzeg3l6ixlrlvnei7wept5kmfd6c2ncz3ucl466xhucu");
        assertEq(agentId, 1);
        assertEq(identity.ownerOf(agentId), agent);

        // Client gives verifiable feedback after task completion
        bytes32 taskHash = keccak256("task-payment-001");
        reputation.giveFeedback(agentId, 95, taskHash, "Fast LLM inference delivery");

        (uint256 totalFeedback, uint256 averageScore, uint256 disputeCount) = reputation.getSummary(agentId);
        assertEq(totalFeedback, 1);
        assertEq(averageScore, 95);
        assertEq(disputeCount, 0);
    }

    function test_GaslessDeposit_WithAuthorization() public {
        uint256 depositKey = 0xA11CE;
        address depositor = vm.addr(depositKey);
        uint256 depositAmount = 25 * TUSD8_UNIT;

        tusd8.mint(depositor, depositAmount);
        assertEq(tusd8.balanceOf(depositor), depositAmount);

        bytes32 nonce = keccak256("nonce-deposit-1");
        uint256 validAfter = 0;
        uint256 validBefore = block.timestamp + 1 hours;

        bytes32 structHash = keccak256(
            abi.encode(
                tusd8.RECEIVE_WITH_AUTHORIZATION_TYPEHASH(),
                depositor,
                address(vault),
                depositAmount,
                validAfter,
                validBefore,
                nonce
            )
        );

        bytes32 digest = keccak256(
            abi.encodePacked("\x19\x01", tusd8.DOMAIN_SEPARATOR(), structHash)
        );

        (uint8 v, bytes32 r, bytes32 s) = vm.sign(depositKey, digest);

        // Relayer submits gaslessly on behalf of depositor
        address relayer = address(0x7777);
        vm.prank(relayer);
        vault.depositWithAuthorization(
            address(tusd8),
            depositor,
            depositAmount,
            validAfter,
            validBefore,
            nonce,
            v,
            r,
            s
        );

        assertEq(tusd8.balanceOf(address(vault)), (1000 + 25) * TUSD8_UNIT);
        assertEq(tusd8.balanceOf(depositor), 0);
    }

    function test_VetoRecovery_PreservesFrozenStatus() public {
        vm.prank(detector);
        vault.freezeAgent("ANOMALY_BEFORE_RECOVERY");
        assertEq(uint8(vault.getStatus()), uint8(IAgentVault.AgentStatus.FROZEN));

        vm.prank(guardians[0]);
        uint256 recoveryId = vault.requestRecovery(owner, address(0x6666));
        vm.prank(guardians[1]);
        vault.approveRecovery(recoveryId);
        vm.prank(guardians[2]);
        vault.approveRecovery(recoveryId);
        assertEq(uint8(vault.getStatus()), uint8(IAgentVault.AgentStatus.RECOVERY_PENDING));

        vm.prank(owner);
        vault.vetoRecovery(recoveryId);
        assertEq(uint8(vault.getStatus()), uint8(IAgentVault.AgentStatus.FROZEN));
    }

    function test_ZeroTokenPolicy_BlocksTransfers() public {
        vm.prank(owner);
        vault.setTokenPolicy(address(tusd8), 0, 0);

        bytes memory callData = abi.encodeWithSelector(
            vault.ERC20_TRANSFER(),
            merchant,
            1 * TUSD8_UNIT
        );

        vm.prank(agent);
        vm.expectRevert("AgentVault: TOKEN_TX_LIMIT_EXCEEDED");
        vault.executeByAgent(address(tusd8), 0, callData);
    }

    // =========================================================================
    // Security Hardening & EIP-2612 Permit Tests
    // =========================================================================

    function _buildUserOp(address sender, bytes memory callData, uint256 nonce)
        internal
        pure
        returns (UserOperation memory op)
    {
        op = UserOperation({
            sender: sender,
            nonce: nonce,
            initCode: "",
            callData: callData,
            callGasLimit: 200_000,
            verificationGasLimit: 150_000,
            preVerificationGas: 50_000,
            maxFeePerGas: 1 gwei,
            maxPriorityFeePerGas: 1 gwei,
            paymasterAndData: "",
            signature: ""
        });
    }

    function _signUserOp(uint256 pk, UserOperation memory op) internal view returns (bytes memory) {
        bytes32 opHash = entryPoint.getUserOpHash(op);
        bytes32 ethHash = keccak256(abi.encodePacked("\x19Ethereum Signed Message:\n32", opHash));
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(pk, ethHash);
        return abi.encodePacked(r, s, v);
    }

    function _reachRecoveryThreshold(address proposedNewOwner, address proposedNewAgent)
        internal
        returns (uint256 recoveryId)
    {
        vm.prank(guardians[0]);
        recoveryId = vault.requestRecovery(proposedNewOwner, proposedNewAgent);
        vm.prank(guardians[1]);
        vault.approveRecovery(recoveryId);
        vm.prank(guardians[2]);
        vault.approveRecovery(recoveryId);
    }

    function test_Constructor_RevertZeroEntryPoint() public {
        vm.expectRevert("AgentVault: invalid entryPoint");
        new AgentVault(IEntryPoint(address(0)), owner, guardians, 48 hours);
    }

    function test_Constructor_RevertGuardianIsOwner() public {
        address[5] memory badGuardians = guardians;
        badGuardians[2] = owner;
        vm.expectRevert("AgentVault: guardian cannot be owner");
        new AgentVault(IEntryPoint(address(entryPoint)), owner, badGuardians, 48 hours);
    }

    function test_Constructor_RevertDuplicateGuardian() public {
        address[5] memory dupGuardians = guardians;
        dupGuardians[4] = guardians[1];
        vm.expectRevert("AgentVault: duplicate guardian");
        new AgentVault(IEntryPoint(address(entryPoint)), owner, dupGuardians, 48 hours);
    }

    function test_SetAgentKey_RevertWhenFrozen() public {
        vm.prank(detector);
        vault.freezeAgent("SECURITY_FREEZE");

        vm.prank(owner);
        vm.expectRevert("AgentVault: cannot set key while frozen or recovery pending");
        vault.setAgentKey(address(0xBEEF), block.timestamp + 30 days);

        vm.prank(owner);
        vault.unfreezeAgent();

        vm.prank(owner);
        vault.setAgentKey(address(0xBEEF), block.timestamp + 30 days);
        assertEq(vault.agentKey(), address(0xBEEF));
    }

    function test_SetAgentKey_RevertWhenRecoveryPending() public {
        _reachRecoveryThreshold(owner, address(0x6666));
        assertEq(uint8(vault.getStatus()), uint8(IAgentVault.AgentStatus.RECOVERY_PENDING));

        vm.prank(owner);
        vm.expectRevert("AgentVault: cannot set key while frozen or recovery pending");
        vault.setAgentKey(address(0xBEEF), block.timestamp + 30 days);
    }

    function test_ConcurrentRecovery_VetoOneKeepsRecoveryPending() public {
        uint256 rec1 = _reachRecoveryThreshold(owner, address(0x6666));
        uint256 rec2 = _reachRecoveryThreshold(owner, address(0x7777));

        assertEq(vault.pendingRecoveryCount(), 2);
        assertEq(uint8(vault.getStatus()), uint8(IAgentVault.AgentStatus.RECOVERY_PENDING));

        // Vetoing the first recovery must keep RECOVERY_PENDING while the second remains pending
        vm.prank(owner);
        vault.vetoRecovery(rec1);

        assertEq(vault.pendingRecoveryCount(), 1);
        assertEq(uint8(vault.getStatus()), uint8(IAgentVault.AgentStatus.RECOVERY_PENDING));

        bytes memory callData = abi.encodeWithSelector(vault.ERC20_TRANSFER(), merchant, 1 * TUSD8_UNIT);
        vm.prank(agent);
        vm.expectRevert("AgentVault: RECOVERY_PENDING");
        vault.executeByAgent(address(tusd8), 0, callData);

        // Vetoing the final recovery restores ACTIVE
        vm.prank(owner);
        vault.vetoRecovery(rec2);

        assertEq(vault.pendingRecoveryCount(), 0);
        assertEq(uint8(vault.getStatus()), uint8(IAgentVault.AgentStatus.ACTIVE));

        vm.prank(agent);
        vault.executeByAgent(address(tusd8), 0, callData);
        assertEq(tusd8.balanceOf(merchant), 1 * TUSD8_UNIT);
    }

    function test_ConcurrentRecovery_VetoUnmetDoesNotClearPendingAndPreservesFrozen() public {
        vm.prank(detector);
        vault.freezeAgent("PRE_RECOVERY_FREEZE");

        uint256 rec1 = _reachRecoveryThreshold(owner, address(0x6666));

        // rec2 only has 1 approval (threshold not met)
        vm.prank(guardians[0]);
        uint256 rec2 = vault.requestRecovery(owner, address(0x7777));

        vm.prank(owner);
        vault.vetoRecovery(rec2);

        assertEq(vault.pendingRecoveryCount(), 1);
        assertEq(uint8(vault.getStatus()), uint8(IAgentVault.AgentStatus.RECOVERY_PENDING));

        uint256 rec3 = _reachRecoveryThreshold(owner, address(0x8888));
        assertEq(vault.pendingRecoveryCount(), 2);

        vm.prank(owner);
        vault.vetoRecovery(rec1);
        assertEq(vault.pendingRecoveryCount(), 1);
        assertEq(uint8(vault.getStatus()), uint8(IAgentVault.AgentStatus.RECOVERY_PENDING));

        vm.prank(owner);
        vault.vetoRecovery(rec3);
        assertEq(vault.pendingRecoveryCount(), 0);
        assertEq(uint8(vault.getStatus()), uint8(IAgentVault.AgentStatus.FROZEN));
    }

    function test_ConcurrentRecovery_ExecuteOneKeepsRecoveryPendingWhileSecondPending() public {
        address newOwner = address(0xCAFE);
        address newAgent = address(0xDEAD);

        uint256 rec1 = _reachRecoveryThreshold(newOwner, newAgent);
        uint256 rec2 = _reachRecoveryThreshold(owner, address(0xBEEF));
        assertEq(vault.pendingRecoveryCount(), 2);

        vm.warp(block.timestamp + 48 hours + 1);
        vault.executeRecovery(rec1);

        assertEq(vault.owner(), newOwner);
        assertEq(vault.agentKey(), newAgent);
        assertEq(vault.pendingRecoveryCount(), 1);
        assertEq(uint8(vault.getStatus()), uint8(IAgentVault.AgentStatus.RECOVERY_PENDING));

        bytes memory callData = abi.encodeWithSelector(vault.ERC20_TRANSFER(), merchant, 1 * TUSD8_UNIT);
        vm.prank(newAgent);
        vm.expectRevert("AgentVault: RECOVERY_PENDING");
        vault.executeByAgent(address(tusd8), 0, callData);

        // New owner vetoes remaining pending recovery, unlocking newAgent
        vm.prank(newOwner);
        vault.vetoRecovery(rec2);
        assertEq(vault.pendingRecoveryCount(), 0);
        assertEq(uint8(vault.getStatus()), uint8(IAgentVault.AgentStatus.ACTIVE));

        vm.prank(newAgent);
        vault.executeByAgent(address(tusd8), 0, callData);
        assertEq(tusd8.balanceOf(merchant), 1 * TUSD8_UNIT);
    }

    function test_FreezeDuringRecoveryPending_PreservesFrozenAfterVeto() public {
        uint256 rec1 = _reachRecoveryThreshold(owner, address(0x6666));

        vm.prank(detector);
        vault.freezeAgent("ANOMALY_DURING_RECOVERY");
        assertEq(uint8(vault.getStatus()), uint8(IAgentVault.AgentStatus.RECOVERY_PENDING));

        vm.prank(owner);
        vault.vetoRecovery(rec1);
        assertEq(vault.pendingRecoveryCount(), 0);
        assertEq(uint8(vault.getStatus()), uint8(IAgentVault.AgentStatus.FROZEN));
    }

    function test_RecoveredStatus_BlockedInExecuteByAgentAndValidateUserOp() public {
        uint256 rec1 = _reachRecoveryThreshold(owner, address(0));
        vm.warp(block.timestamp + 48 hours + 1);
        vault.executeRecovery(rec1);

        assertEq(uint8(vault.getStatus()), uint8(IAgentVault.AgentStatus.RECOVERED));
        assertEq(vault.agentKey(), address(0));

        bytes memory callData = abi.encodeWithSelector(vault.ERC20_TRANSFER(), merchant, 1 * TUSD8_UNIT);
        vm.prank(owner);
        vm.expectEmit(true, true, false, true);
        emit IAgentVault.TransactionBlocked("AGENT_RECOVERED", address(tusd8), 0);
        vm.expectRevert("AgentVault: AGENT_RECOVERED");
        vault.executeByAgent(address(tusd8), 0, callData);

        // Also test explicit AgentStatus.RECOVERED guard inside validateUserOp
        uint256 tempAgentPk = 0xA9E17;
        address tempAgent = vm.addr(tempAgentPk);
        stdstore.target(address(vault)).sig("agentKey()").checked_write(tempAgent);

        UserOperation memory op = _buildUserOp(
            address(vault),
            abi.encodeWithSelector(vault.execute.selector, address(tusd8), 0, callData),
            0
        );
        op.signature = _signUserOp(tempAgentPk, op);
        bytes32 opHash = entryPoint.getUserOpHash(op);

        vm.prank(address(entryPoint));
        vm.expectEmit(true, true, false, true);
        emit IAgentVault.TransactionBlocked("AGENT_RECOVERED", address(0), 0);
        uint256 validation = vault.validateUserOp(op, opHash, 0);
        assertEq(validation, 1);
    }

    function test_ValidateUserOp_MalformedSignature_ReturnsFailedWithoutRevert() public {
        bytes memory inner = abi.encodeWithSelector(vault.ERC20_TRANSFER(), merchant, 1 * TUSD8_UNIT);
        bytes memory execData = abi.encodeWithSelector(vault.execute.selector, address(tusd8), 0, inner);
        UserOperation memory op = _buildUserOp(address(vault), execData, 0);
        bytes32 opHash = entryPoint.getUserOpHash(op);

        // 1. Empty signature (0 bytes)
        op.signature = "";
        vm.prank(address(entryPoint));
        assertEq(vault.validateUserOp(op, opHash, 0), 1);

        // 2. Truncated 64-byte signature
        op.signature = new bytes(64);
        vm.prank(address(entryPoint));
        assertEq(vault.validateUserOp(op, opHash, 0), 1);

        // 3. Malleable high-s signature
        op.signature = abi.encodePacked(
            bytes32(uint256(1)),
            bytes32(0x7FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF5D576E7357A4501DDFE92F46681B20A1),
            uint8(27)
        );
        vm.prank(address(entryPoint));
        assertEq(vault.validateUserOp(op, opHash, 0), 1);
    }

    function test_ExecuteWithApproval_MalformedSignatureAndValidApproval() public {
        uint256 ownerPk = 0x123456;
        address localOwner = vm.addr(ownerPk);
        AgentVault localVault = new AgentVault(IEntryPoint(address(entryPoint)), localOwner, guardians, 48 hours);
        vm.deal(address(localVault), 2 ether);

        uint256 expiry = block.timestamp + 1 hours;
        bytes memory emptySig = "";
        vm.expectRevert("INVALID_OWNER_APPROVAL");
        localVault.executeWithApproval(merchant, 0.5 ether, "", 1, expiry, emptySig);

        bytes memory shortSig = new bytes(64);
        vm.expectRevert("INVALID_OWNER_APPROVAL");
        localVault.executeWithApproval(merchant, 0.5 ether, "", 1, expiry, shortSig);

        bytes memory highSSig = abi.encodePacked(
            bytes32(uint256(1)),
            bytes32(0x7FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF5D576E7357A4501DDFE92F46681B20A1),
            uint8(27)
        );
        vm.expectRevert("INVALID_OWNER_APPROVAL");
        localVault.executeWithApproval(merchant, 0.5 ether, "", 1, expiry, highSSig);

        // Valid owner signature succeeds once and blocks replay
        bytes32 approvalHash = keccak256(
            abi.encode(address(localVault), merchant, uint256(0.5 ether), keccak256(""), uint256(1), expiry, block.chainid)
        );
        bytes32 ethHash = keccak256(abi.encodePacked("\x19Ethereum Signed Message:\n32", approvalHash));
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(ownerPk, ethHash);
        bytes memory sig = abi.encodePacked(r, s, v);

        uint256 beforeBal = merchant.balance;
        localVault.executeWithApproval(merchant, 0.5 ether, "", 1, expiry, sig);
        assertEq(merchant.balance, beforeBal + 0.5 ether);

        vm.expectRevert("APPROVAL_ALREADY_USED");
        localVault.executeWithApproval(merchant, 0.5 ether, "", 1, expiry, sig);
    }

    function _signPermit(
        uint256 pk,
        address ownerAddr,
        address spender,
        uint256 value,
        uint256 nonce,
        uint256 deadline
    ) internal view returns (uint8 v, bytes32 r, bytes32 s) {
        bytes32 structHash = keccak256(
            abi.encode(tusd8.PERMIT_TYPEHASH(), ownerAddr, spender, value, nonce, deadline)
        );
        bytes32 digest = keccak256(abi.encodePacked("\x19\x01", tusd8.DOMAIN_SEPARATOR(), structHash));
        (v, r, s) = vm.sign(pk, digest);
    }

    function test_GaslessDeposit_WithPermit() public {
        uint256 depositKey = 0xB0B;
        address depositor = vm.addr(depositKey);
        uint256 depositAmount = 25 * TUSD8_UNIT;

        tusd8.mint(depositor, depositAmount);
        uint256 deadline = block.timestamp + 1 hours;
        (uint8 v, bytes32 r, bytes32 s) = _signPermit(
            depositKey,
            depositor,
            address(vault),
            depositAmount,
            tusd8.nonces(depositor),
            deadline
        );

        address relayer = address(0x7777);
        vm.prank(relayer);
        vm.expectEmit(true, true, false, true);
        emit IAgentVault.VaultDeposited(address(tusd8), depositor, depositAmount);
        vault.depositWithPermit(address(tusd8), depositor, depositAmount, deadline, v, r, s);

        assertEq(tusd8.balanceOf(address(vault)), (1000 + 25) * TUSD8_UNIT);
        assertEq(tusd8.balanceOf(depositor), 0);
        assertEq(tusd8.nonces(depositor), 1);
    }

    function test_GaslessDeposit_WithPermit_RevertExpiredReplayAndWrongSigner() public {
        uint256 depositKey = 0xB0B;
        address depositor = vm.addr(depositKey);
        uint256 depositAmount = 10 * TUSD8_UNIT;
        tusd8.mint(depositor, 2 * depositAmount);

        // Expired permit
        {
            uint256 expiredDeadline = block.timestamp - 1;
            (uint8 vExp, bytes32 rExp, bytes32 sExp) = _signPermit(
                depositKey, depositor, address(vault), depositAmount, tusd8.nonces(depositor), expiredDeadline
            );
            vm.expectRevert(MockUSD8.PermitExpired.selector);
            vault.depositWithPermit(address(tusd8), depositor, depositAmount, expiredDeadline, vExp, rExp, sExp);
        }

        // Wrong signer
        uint256 deadline = block.timestamp + 1 hours;
        {
            (uint8 vBad, bytes32 rBad, bytes32 sBad) = _signPermit(
                0xDEAD, depositor, address(vault), depositAmount, tusd8.nonces(depositor), deadline
            );
            vm.expectRevert(MockUSD8.InvalidSignature.selector);
            vault.depositWithPermit(address(tusd8), depositor, depositAmount, deadline, vBad, rBad, sBad);
        }

        // Valid permit then replay
        {
            (uint8 vOk, bytes32 rOk, bytes32 sOk) = _signPermit(
                depositKey, depositor, address(vault), depositAmount, tusd8.nonces(depositor), deadline
            );
            vault.depositWithPermit(address(tusd8), depositor, depositAmount, deadline, vOk, rOk, sOk);

            vm.expectRevert(MockUSD8.InvalidSignature.selector);
            vault.depositWithPermit(address(tusd8), depositor, depositAmount, deadline, vOk, rOk, sOk);
        }
    }

    function test_DeployAevum_RejectsUnsupportedChainAndMissingLiveEnv() public {
        DeployAevum deployScript = new DeployAevum();

        // Unsupported chainId must revert
        vm.chainId(1);
        vm.expectRevert("DeployAevum: unsupported chainId");
        deployScript.run();

        // Live Aevum chainId (44005) without AGENT_ADDRESS env var must fail loudly
        vm.chainId(44005);
        vm.expectRevert();
        deployScript.run();

        // Fork chainId (440050) without env vars must fail loudly
        vm.chainId(440050);
        vm.expectRevert();
        deployScript.run();
    }
}
