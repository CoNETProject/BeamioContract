import { defineConfig } from "hardhat/config"
import hardhatToolboxMochaEthers from "@nomicfoundation/hardhat-toolbox-mocha-ethers"
import * as dotenv from "dotenv"

dotenv.config()

/**
 * UI88-97 VDR publish profile:
 * - solc 0.8.33 / optimizer.runs=0 / viaIR — aimed at live VDR baseline
 * - Tip 6f1a887… historically used runs=50 for AA; that is an explicit delta (see docs/)
 * - A.2 remains OPEN until a real 0.8.33 binary produces matching bytecode
 */
export default defineConfig({
  plugins: [hardhatToolboxMochaEthers],
  paths: {
    sources: "src",
  },
  solidity: {
    version: "0.8.33",
    settings: {
      optimizer: {
        enabled: true,
        runs: 0,
      },
      viaIR: true,
      evmVersion: "cancun",
      metadata: {
        bytecodeHash: "none",
      },
    },
  },
  networks: {
    conet: {
      type: "http",
      chainType: "l1",
      url: process.env.CONET_RPC_URL || "https://rpc1.conet.network",
      accounts: process.env.PRIVATE_KEY ? [process.env.PRIVATE_KEY] : [],
      chainId: 224422,
    },
    base: {
      type: "http",
      chainType: "l1",
      url: process.env.BASE_RPC_URL || "https://mainnet.base.org",
      accounts: process.env.PRIVATE_KEY ? [process.env.PRIVATE_KEY] : [],
      chainId: 8453,
    },
    baseSepolia: {
      type: "http",
      chainType: "l1",
      url: process.env.BASE_SEPOLIA_RPC_URL || "https://sepolia.base.org",
      accounts: process.env.PRIVATE_KEY ? [process.env.PRIVATE_KEY] : [],
      chainId: 84532,
    },
  },
  etherscan: {
    apiKey: {
      base: process.env.BASESCAN_API_KEY || "",
      baseSepolia: process.env.BASESCAN_API_KEY || "",
    },
  },
})
