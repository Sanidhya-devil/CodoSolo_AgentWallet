// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import "forge-std/Test.sol";
import "forge-std/StdInvariant.sol";
import "../src/AgentVault.sol";
import "../src/mocks/MockUSD8.sol";
import "../src/mocks/MockEntryPoint.sol";

contract AgentVaultHandler is Test {
    AgentVault public vault;
    MockUSD8 public tusd8;
    MockEntryPoint public entryPoint;

    address public owner;
    address public agent;
    uint256 public agentPk;
    address public primaryAgent;
    uint256 public primaryAgentPk;
    address public altAgent;
    uint256 public altAgentPk;
    address public detector;
    address public allowedRecipient;
    address public unapprovedRecipient;
    address[5] public guardians;

    uint256 public constant ETH_PER_TX_CAP = 0.1 ether;
    uint256 public constant ETH_DAILY_CAP = 0.3 ether;
    uint256 public constant TOKEN_PER_TX_CAP = 5 * 1e6;
    uint256 public constant TOKEN_DAILY_CAP = 10 * 1e6;

    uint256 public initialVaultEth;
    uint256 public initialVaultToken;
    uint256 public initialAllowedEth;
    uint256 public initialUnapprovedEth;

    uint256 public ghostEthSpentToAllowed;
    uint256 public ghostTokenSpentToAllowed;
    uint256 public ghostTotalTokenDeposited;
    uint256 public ghostOpNonce;

    uint256[] public recoveryIds;
    bool public policyViolationDetected;
    bool public authViolationDetected;

    constructor(
        AgentVault _vault,
        MockUSD8 _tusd8,
        MockEntryPoint _entryPoint,
        address _owner,
        uint256 _agentPk,
        uint256 _altAgentPk,
        address _detector,
        address _allowedRecipient,
        address _unapprovedRecipient,
        address[5] memory _guardians
    ) {
        vault = _vault;
        tusd8 = _tusd8;
        entryPoint = _entryPoint;
        owner = _owner;
        primaryAgentPk = _agentPk;
        primaryAgent = vm.addr(_agentPk);
        agentPk = _agentPk;
        agent = primaryAgent;
        altAgentPk = _altAgentPk;
        altAgent = vm.addr(_altAgentPk);
        detector = _detector;
        allowedRecipient = _allowedRecipient;
        unapprovedRecipient = _unapprovedRecipient;
        guardians = _guardians;

        initialVaultEth = address(vault).balance;
        initialVaultToken = tusd8.balanceOf(address(vault));
        initialAllowedEth = allowedRecipient.balance;
        initialUnapprovedEth = unapprovedRecipient.balance;
    }

    function _canAgentSpendEth(address recipient, uint256 amount) internal view returns (bool) {
        if (vault.getStatus() != IAgentVault.AgentStatus.ACTIVE) return false;
        if (recipient != allowedRecipient) return false;
        if (amount > ETH_PER_TX_CAP) return false;
        if (vault.getSpentToday() + amount > ETH_DAILY_CAP) return false;
        if (address(vault).balance < amount) return false;
        return true;
    }

    function _canAgentSpendToken(address recipient, uint256 amount) internal view returns (bool) {
        if (vault.getStatus() != IAgentVault.AgentStatus.ACTIVE) return false;
        if (recipient != allowedRecipient) return false;
        if (amount > TOKEN_PER_TX_CAP) return false;
        if (vault.getTokenSpentToday(address(tusd8)) + amount > TOKEN_DAILY_CAP) return false;
        if (tusd8.balanceOf(address(vault)) < amount) return false;
        return true;
    }

    function agentTransferEth(uint256 rawAmount, bool toAllowed, bool viaEntryPoint) external {
        uint256 amount = bound(rawAmount, 0, 0.25 ether);
        address dest = toAllowed ? allowedRecipient : unapprovedRecipient;
        bool expectedSuccess = _canAgentSpendEth(dest, amount);

        uint256 vaultBefore = address(vault).balance;
        uint256 destBefore = dest.balance;

        if (viaEntryPoint) {
            UserOperation memory op = UserOperation({
                sender: address(vault),
                nonce: ghostOpNonce,
                initCode: "",
                callData: abi.encodeWithSelector(vault.execute.selector, dest, amount, ""),
                callGasLimit: 200_000,
                verificationGasLimit: 150_000,
                preVerificationGas: 50_000,
                maxFeePerGas: 1 gwei,
                maxPriorityFeePerGas: 1 gwei,
                paymasterAndData: "",
                signature: ""
            });
            bytes32 opHash = entryPoint.getUserOpHash(op);
            bytes32 ethHash = keccak256(abi.encodePacked("\x19Ethereum Signed Message:\n32", opHash));
            (uint8 v, bytes32 r, bytes32 s) = vm.sign(agentPk, ethHash);
            op.signature = abi.encodePacked(r, s, v);

            UserOperation[] memory ops = new UserOperation[](1);
            ops[0] = op;
            try entryPoint.handleOps(ops, payable(owner)) {
                if (!expectedSuccess) {
                    policyViolationDetected = true;
                }
                ghostOpNonce += 1;
                ghostEthSpentToAllowed += amount;
            } catch {
                if (address(vault).balance != vaultBefore || dest.balance != destBefore) {
                    policyViolationDetected = true;
                }
            }
        } else {
            vm.prank(agent);
            try vault.executeByAgent(dest, amount, "") {
                if (!expectedSuccess) {
                    policyViolationDetected = true;
                }
                ghostEthSpentToAllowed += amount;
            } catch {
                if (address(vault).balance != vaultBefore || dest.balance != destBefore) {
                    policyViolationDetected = true;
                }
            }
        }
    }

    function agentTransferToken(uint256 rawAmount, bool toAllowed) external {
        uint256 amount = bound(rawAmount, 0, 15 * 1e6);
        address recipient = toAllowed ? allowedRecipient : unapprovedRecipient;
        bool expectedSuccess = _canAgentSpendToken(recipient, amount);

        uint256 vaultBefore = tusd8.balanceOf(address(vault));
        uint256 destBefore = tusd8.balanceOf(recipient);

        bytes memory inner = abi.encodeWithSelector(tusd8.transfer.selector, recipient, amount);
        vm.prank(agent);
        try vault.executeByAgent(address(tusd8), 0, inner) {
            if (!expectedSuccess) {
                policyViolationDetected = true;
            }
            ghostTokenSpentToAllowed += amount;
        } catch {
            if (tusd8.balanceOf(address(vault)) != vaultBefore || tusd8.balanceOf(recipient) != destBefore) {
                policyViolationDetected = true;
            }
        }
    }

    function detectorFreeze() external {
        if (vault.agentStatus() == IAgentVault.AgentStatus.REVOKED) return;
        vm.prank(detector);
        vault.freezeAgent("HANDLER_BURST_FREEZE");
    }

    function ownerUnfreeze() external {
        vm.prank(owner);
        try vault.unfreezeAgent() {} catch {}
    }

    function warpTime(uint256 rawDelta) external {
        uint256 delta = bound(rawDelta, 1, 2 days);
        vm.warp(block.timestamp + delta);
    }

    function guardianRequestRecovery(uint256 guardianIdxSeed, bool useZeroAgent) external {
        if (recoveryIds.length >= 4) return;
        address g = guardians[guardianIdxSeed % 5];
        address nextAgent = useZeroAgent ? address(0) : (agent == altAgent ? primaryAgent : altAgent);
        vm.prank(g);
        uint256 id = vault.requestRecovery(owner, nextAgent);
        recoveryIds.push(id);
    }

    function guardianApproveRecovery(uint256 guardianIdxSeed, uint256 recIdxSeed) external {
        if (recoveryIds.length == 0) return;
        uint256 id = recoveryIds[recIdxSeed % recoveryIds.length];
        address g = guardians[guardianIdxSeed % 5];
        vm.prank(g);
        try vault.approveRecovery(id) {} catch {}
    }

    function ownerVetoRecovery(uint256 recIdxSeed) external {
        if (recoveryIds.length == 0) return;
        uint256 id = recoveryIds[recIdxSeed % recoveryIds.length];
        vm.prank(owner);
        try vault.vetoRecovery(id) {} catch {}
    }

    function executeRecovery(uint256 recIdxSeed) external {
        if (recoveryIds.length == 0) return;
        uint256 id = recoveryIds[recIdxSeed % recoveryIds.length];
        (, , address proposedAgent, , , , ) = vault.recoveryRequests(id);
        try vault.executeRecovery(id) {
            if (proposedAgent == altAgent) {
                agent = altAgent;
                agentPk = altAgentPk;
            } else if (proposedAgent == primaryAgent) {
                agent = primaryAgent;
                agentPk = primaryAgentPk;
            }
        } catch {}
    }

    function depositViaPermit(uint256 rawAmount) external {
        uint256 amount = bound(rawAmount, 1e6, 50 * 1e6);
        uint256 depositorPk = 0xD390517;
        address depositor = vm.addr(depositorPk);
        tusd8.mint(depositor, amount);

        uint256 deadline = block.timestamp + 1 hours;
        bytes32 structHash = keccak256(
            abi.encode(tusd8.PERMIT_TYPEHASH(), depositor, address(vault), amount, tusd8.nonces(depositor), deadline)
        );
        bytes32 digest = keccak256(abi.encodePacked("\x19\x01", tusd8.DOMAIN_SEPARATOR(), structHash));
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(depositorPk, digest);

        vault.depositWithPermit(address(tusd8), depositor, amount, deadline, v, r, s);
        ghostTotalTokenDeposited += amount;
    }

    function unauthorizedAttempts(uint256 rawAmount) external {
        address attacker = address(0xBADC0DE);
        uint256 amount = bound(rawAmount, 1, 0.05 ether);

        vm.startPrank(attacker);
        try vault.freezeAgent("FAKE") { authViolationDetected = true; } catch {}
        try vault.unfreezeAgent() { authViolationDetected = true; } catch {}
        try vault.setPolicy(10 ether, 10 ether, 1 days, block.timestamp + 365 days) {
            authViolationDetected = true;
        } catch {}
        try vault.executeByAgent(allowedRecipient, amount, "") { authViolationDetected = true; } catch {}
        if (recoveryIds.length > 0) {
            try vault.vetoRecovery(recoveryIds[0]) { authViolationDetected = true; } catch {}
        }
        vm.stopPrank();
    }
}

contract AgentVaultInvariantTest is StdInvariant, Test {
    AgentVault public vault;
    MockUSD8 public tusd8;
    MockEntryPoint public entryPoint;
    AgentVaultHandler public handler;

    address public owner = address(0x1111);
    uint256 public agentPk = 0x2222;
    uint256 public altAgentPk = 0x2223;
    address public detector = address(0x3333);
    address public allowedRecipient = address(0x4444);
    address public unapprovedRecipient = address(0x9999);
    address[5] public guardians = [
        address(0x5001),
        address(0x5002),
        address(0x5003),
        address(0x5004),
        address(0x5005)
    ];

    function setUp() public {
        vm.startPrank(owner);
        entryPoint = new MockEntryPoint();
        tusd8 = new MockUSD8();
        vault = new AgentVault(IEntryPoint(address(entryPoint)), owner, guardians, 48 hours);

        uint256 expiry = block.timestamp + 365 days;
        vault.setPolicy(0.1 ether, 0.3 ether, 1 days, expiry);
        vault.setAgentKey(vm.addr(agentPk), expiry);
        vault.setAuthorizedDetector(detector);
        vault.setAllowedRecipient(allowedRecipient, true);
        vault.setAllowedTarget(address(tusd8), true);
        vault.setAllowedSelector(address(tusd8), vault.ERC20_TRANSFER(), true);
        vault.setTokenPolicy(address(tusd8), 5 * 1e6, 10 * 1e6);

        vm.deal(address(vault), 10 ether);
        tusd8.mint(address(vault), 1_000 * 1e6);
        vm.stopPrank();

        handler = new AgentVaultHandler(
            vault,
            tusd8,
            entryPoint,
            owner,
            agentPk,
            altAgentPk,
            detector,
            allowedRecipient,
            unapprovedRecipient,
            guardians
        );

        targetContract(address(handler));
    }

    function invariant_EthBalanceConservation() public view {
        assertEq(address(vault).balance + handler.ghostEthSpentToAllowed(), handler.initialVaultEth());
        assertEq(allowedRecipient.balance, handler.initialAllowedEth() + handler.ghostEthSpentToAllowed());
        assertEq(unapprovedRecipient.balance, handler.initialUnapprovedEth());
    }

    function invariant_TokenBalanceConservation() public view {
        assertEq(
            tusd8.balanceOf(address(vault)) + handler.ghostTokenSpentToAllowed(),
            handler.initialVaultToken() + handler.ghostTotalTokenDeposited()
        );
        assertEq(tusd8.balanceOf(allowedRecipient), handler.ghostTokenSpentToAllowed());
        assertEq(tusd8.balanceOf(unapprovedRecipient), 0);
    }

    function invariant_SpentTodayWithinDailyCaps() public view {
        assertLe(vault.getSpentToday(), 0.3 ether);
        assertLe(vault.getTokenSpentToday(address(tusd8)), 10 * 1e6);
    }

    function invariant_PendingRecoveryConsistency() public view {
        uint256 pending = vault.pendingRecoveryCount();
        IAgentVault.AgentStatus st = vault.agentStatus();
        if (pending > 0) {
            assertTrue(
                st == IAgentVault.AgentStatus.RECOVERY_PENDING || st == IAgentVault.AgentStatus.REVOKED,
                "Pending recovery must keep agent contained"
            );
        }
    }

    function invariant_GuardiansValidAndDistinct() public view {
        for (uint256 i = 0; i < 5; i++) {
            address gi = vault.guardians(i);
            assertTrue(gi != address(0));
            assertTrue(gi != vault.owner());
            assertTrue(vault.isGuardian(gi));
            for (uint256 j = i + 1; j < 5; j++) {
                assertTrue(gi != vault.guardians(j));
            }
        }
    }

    function invariant_AgentKeyNeverOwner() public view {
        assertTrue(vault.agentKey() != vault.owner());
    }

    function invariant_NoPolicyOrAuthBypass() public view {
        assertFalse(handler.policyViolationDetected());
        assertFalse(handler.authViolationDetected());
    }
}
