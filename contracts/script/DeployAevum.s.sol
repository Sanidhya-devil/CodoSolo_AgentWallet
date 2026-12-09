// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Script, console} from "forge-std/Script.sol";
import "../src/AgentVault.sol";
import "../src/ERC8004Identity.sol";
import "../src/ERC8004Reputation.sol";
import "../src/mocks/MockUSD8.sol";
import "../src/mocks/MockEntryPoint.sol";

/// @notice Deploys AgentVault, ERC8004Identity, and ERC8004Reputation to QDay Aevum Testnet (chain 44005),
///         fork (440050), or local Anvil (31337), and emits deployments JSON.
contract DeployAevum is Script {
    address constant AEVUM_TUSD8 = 0x456569838f1d43009A91ebA4263147Afd7233483;
    uint256 constant ANVIL_CHAIN = 31337;
    uint256 constant FORK_CHAIN = 440050;
    uint256 constant AEVUM_CHAIN = 44005;

    // Local Anvil defaults (ONLY permitted when block.chainid == 31337)
    address constant ANVIL_AGENT_DEFAULT = 0x70997970C51812dc3A010C7d01b50e0d17dc79C8;
    address constant ANVIL_DETECTOR_DEFAULT = 0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC;
    address constant ANVIL_MERCHANT_DEFAULT = 0x90F79bf6EB2c4f870365E785982E1f101E93b906;
    address constant ANVIL_GUARDIAN_1 = 0x14dC79964da2C08b23698B3D3cc7Ca32193d9955;
    address constant ANVIL_GUARDIAN_2 = 0x23618e81E3f5cdF7f54C3d65f7FBc0aBf5B21E8f;
    address constant ANVIL_GUARDIAN_3 = 0xa0Ee7A142d267C1f36714E4a8F75612F20a79720;
    address constant ANVIL_GUARDIAN_4 = 0xBcd4042DE499D14e55001CcbB24a551F3b954096;
    address constant ANVIL_GUARDIAN_5 = 0x71bE63f3384f5fb98995898A86B02Fb2426c5788;

    function _loadAddress(
        string memory envKey,
        bool isLocal,
        address localDefault
    ) internal view returns (address addr) {
        if (isLocal) {
            addr = vm.envOr(envKey, localDefault);
        } else {
            addr = vm.envAddress(envKey);
        }
        require(addr != address(0), string.concat("DeployAevum: zero ", envKey));
    }

    struct DeployAddresses {
        address deployer;
        address vault;
        address entryPoint;
        address identity;
        address reputation;
        address token;
        address merchant;
        address agentKey;
        address detector;
    }

    function _writeManifestAndLog(bool isLocal, DeployAddresses memory addrs) internal {
        string memory rpcUrl = isLocal
            ? vm.envOr("RPC_URL", string("http://127.0.0.1:8545"))
            : (block.chainid == FORK_CHAIN
                ? vm.envOr("RPC_URL", string("http://127.0.0.1:8555"))
                : "https://rpc-test.qday.info");
        string memory explorerUrl = block.chainid == AEVUM_CHAIN ? "https://explorer-test.qday.info" : "";
        string memory outPath = isLocal ? "../deployments.local.json" : "../deployments.json";

        string memory jsonKey = "deployment";
        vm.serializeUint(jsonKey, "chainId", block.chainid);
        vm.serializeString(jsonKey, "rpcUrl", rpcUrl);
        vm.serializeString(jsonKey, "explorerUrl", explorerUrl);
        vm.serializeAddress(jsonKey, "vault", addrs.vault);
        vm.serializeAddress(jsonKey, "identity", addrs.identity);
        vm.serializeAddress(jsonKey, "reputation", addrs.reputation);
        vm.serializeAddress(jsonKey, "tusd8", addrs.token);
        vm.serializeAddress(jsonKey, "entryPoint", addrs.entryPoint);
        vm.serializeAddress(jsonKey, "owner", addrs.deployer);
        vm.serializeAddress(jsonKey, "agent", addrs.agentKey);
        string memory finalJson = vm.serializeAddress(jsonKey, "detector", addrs.detector);
        vm.writeJson(finalJson, outPath);

        console.log("==================================================");
        console.log("AEVUM DEPLOYMENT COMPLETED");
        console.log("==================================================");
        console.log("Chain ID         :", block.chainid);
        console.log("Deployer / Owner :", addrs.deployer);
        console.log("AgentVault       :", addrs.vault);
        console.log("EntryPoint       :", addrs.entryPoint);
        console.log("ERC8004Identity  :", addrs.identity);
        console.log("ERC8004Reputation:", addrs.reputation);
        console.log("tUSD8 Token      :", addrs.token);
        console.log("Merchant Recipient:", addrs.merchant);
        console.log("Agent Key        :", addrs.agentKey);
        console.log("Detector         :", addrs.detector);
        console.log("Manifest Written :", outPath);
        console.log("==================================================");
    }

    function run()
        external
        returns (
            AgentVault vault,
            ERC8004Identity identity,
            ERC8004Reputation reputation,
            address token
        )
    {
        require(
            block.chainid == AEVUM_CHAIN || block.chainid == FORK_CHAIN || block.chainid == ANVIL_CHAIN,
            "DeployAevum: unsupported chainId"
        );
        bool isLocal = (block.chainid == ANVIL_CHAIN);

        // Load required addresses; Anvil defaults are ONLY allowed on chainId 31337
        address agentKey = _loadAddress("AGENT_ADDRESS", isLocal, ANVIL_AGENT_DEFAULT);
        address detector = _loadAddress("DETECTOR_ADDRESS", isLocal, ANVIL_DETECTOR_DEFAULT);
        address merchant = _loadAddress("MERCHANT_ADDRESS", isLocal, ANVIL_MERCHANT_DEFAULT);

        address[5] memory guardians = [
            _loadAddress("GUARDIAN_1_ADDRESS", isLocal, ANVIL_GUARDIAN_1),
            _loadAddress("GUARDIAN_2_ADDRESS", isLocal, ANVIL_GUARDIAN_2),
            _loadAddress("GUARDIAN_3_ADDRESS", isLocal, ANVIL_GUARDIAN_3),
            _loadAddress("GUARDIAN_4_ADDRESS", isLocal, ANVIL_GUARDIAN_4),
            _loadAddress("GUARDIAN_5_ADDRESS", isLocal, ANVIL_GUARDIAN_5)
        ];

        vm.startBroadcast();
        (, address deployer,) = vm.readCallers();

        // 1. Identify or deploy token
        if (AEVUM_TUSD8.code.length > 0) {
            token = AEVUM_TUSD8;
        } else {
            MockUSD8 mock = new MockUSD8();
            mock.mint(deployer, 1_000 * 1e6);
            token = address(mock);
        }

        // 2. Deploy ERC-8004 Registries
        identity = new ERC8004Identity();
        reputation = new ERC8004Reputation();

        // 3. EntryPoint (use deployed ENTRYPOINT_ADDRESS if provided with code, otherwise deploy MockEntryPoint)
        address entryPointAddr = vm.envOr("ENTRYPOINT_ADDRESS", address(0));
        if (entryPointAddr == address(0) || entryPointAddr.code.length == 0) {
            MockEntryPoint entryPoint = new MockEntryPoint();
            entryPointAddr = address(entryPoint);
        }

        // 4. Deploy AgentVault Smart Account
        vault = new AgentVault(
            IEntryPoint(entryPointAddr),
            deployer,
            guardians,
            48 hours
        );

        // 5. Initial Policy Configuration (ETH + tUSD8 + Detector + Allowlists)
        uint256 agentExpiry = block.timestamp + 30 days;
        vault.setPolicy(0.1 ether, 0.3 ether, 1 days, agentExpiry);
        vault.setAgentKey(agentKey, agentExpiry);
        vault.setAuthorizedDetector(detector);

        // Allow token target, ERC20 transfer selector, and merchant recipient
        vault.setAllowedTarget(token, true);
        vault.setAllowedSelector(token, vault.ERC20_TRANSFER(), true);
        vault.setAllowedRecipient(merchant, true);

        // Configure $5.00 tUSD8 per-tx cap (5,000,000) and $10.00 daily cap (10,000,000)
        vault.setTokenPolicy(token, 5 * 1e6, 10 * 1e6);

        vm.stopBroadcast();

        // 6. Emit deployment manifest JSON & summary logs
        _writeManifestAndLog(
            isLocal,
            DeployAddresses({
                deployer: deployer,
                vault: address(vault),
                entryPoint: entryPointAddr,
                identity: address(identity),
                reputation: address(reputation),
                token: token,
                merchant: merchant,
                agentKey: agentKey,
                detector: detector
            })
        );
    }
}
