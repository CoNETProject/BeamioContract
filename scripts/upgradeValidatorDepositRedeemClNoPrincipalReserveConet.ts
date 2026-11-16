/**
 * UI88-97B executable upgrade pack — VDR CL settle without 32×staked principalReserve.
 *
 * Tx order (mandatory):
 *   Tx1  Deploy NEW ValidatorDepositRedeemRewardLib
 *   Tx2  Deploy NEW ValidatorDepositRedeem implementation linked to NEW RewardLib
 *        + the 7 live non-RewardLib libraries (NEVER old 0x22fBeEb…)
 *   Tx3  proxy.upgradeToAndCall(NEW_IMPL, 0x)
 *
 * Default = dry-run (no eth_sendTransaction). Broadcast requires BOTH:
 *   ENABLE_MAINNET_BROADCAST=1 (or ENABLE_BROADCAST=1)
 *   CONFIRM_VDR_UPGRADE=YES
 *
 * Auth: mandatory admins(deployer) — fail-closed; SKIP_ADMIN_PRECHECK removed.
 * Gas: fee-rate + ceiling precheck via MAX_FEE_GWEI / MAX_PRIORITY_FEE_GWEI / GAS_CAP_WEI.
 *
 * Usage (dry-run / precheck only — default):
 *   npm run compile
 *   npx hardhat run scripts/upgradeValidatorDepositRedeemClNoPrincipalReserveConet.ts --network conet
 */
import fs from 'fs'
import path from 'path'
import { network as networkModule } from 'hardhat'
import {
	EIP170_MAX,
	EIP1967_IMPL_SLOT,
	EXPECTED_CHAIN_ID,
	LIVE_LIBS_KEEP,
	VDR_FORBIDDEN_REWARD_LIB,
	VDR_LIVE_IMPL_DEFAULT,
	VDR_PROXY_DEFAULT,
	mergeTxOverrides,
	optUint,
	planGasFees,
	requireProxyAdmin,
	upgradeBroadcastEnabled,
} from './vdrClNoPrincipalReserveShared.js'

const PROXY = process.env.VDR_PROXY?.trim() || VDR_PROXY_DEFAULT
const EXPECTED_LIVE_IMPL =
	process.env.VDR_EXPECTED_IMPL?.trim() || VDR_LIVE_IMPL_DEFAULT
const FORBIDDEN_REWARD_LIB =
	process.env.VDR_FORBIDDEN_REWARD_LIB?.trim() || VDR_FORBIDDEN_REWARD_LIB

const LIVE_IMPL_SHA256 =
	'754c1ec742e55c1b2c0720b11e75d2f8b0a38a56d855e0ab7a59a5ae5b62ffba'
const LIVE_REWARD_LIB_SHA256 =
	'3c648b9bc2ef2849419ef556708a0ac821a7979187564f72bc5c1eacae5d7108'

async function codeSha256Hex(
	ethers: Awaited<ReturnType<typeof networkModule.connect>>['ethers'],
	addr: string,
): Promise<{ size: number; sha256: string }> {
	const crypto = await import('crypto')
	const code = await ethers.provider.getCode(addr)
	const hex = code.startsWith('0x') ? code.slice(2) : code
	const buf = Buffer.from(hex, 'hex')
	return {
		size: buf.length,
		sha256: crypto.createHash('sha256').update(buf).digest('hex'),
	}
}

async function main() {
	const { ethers } = await networkModule.connect()
	const [deployer] = await ethers.getSigners()
	const net = await ethers.provider.getNetwork()
	const doBroadcast = upgradeBroadcastEnabled()

	console.log('=== ENG-UI88-97B VDR CL no-principalReserve upgrade pack ===')
	console.log('mode', doBroadcast ? 'BROADCAST' : 'DRY_RUN (default)')
	console.log('deployer', deployer.address)
	console.log('proxy', PROXY)
	console.log('chainId', net.chainId.toString())

	if (net.chainId !== EXPECTED_CHAIN_ID) {
		throw new Error(`Abort: chainId ${net.chainId} ≠ ${EXPECTED_CHAIN_ID}`)
	}

	const nonce = await ethers.provider.getTransactionCount(deployer.address, 'pending')
	const bal = await ethers.provider.getBalance(deployer.address)
	console.log('nonce', nonce)
	console.log('balanceWei', bal.toString())

	const beforeSlot = await ethers.provider.getStorage(PROXY, EIP1967_IMPL_SLOT)
	const beforeImpl = ethers.getAddress('0x' + beforeSlot.slice(-40))
	console.log('currentImpl', beforeImpl)
	if (beforeImpl.toLowerCase() !== EXPECTED_LIVE_IMPL.toLowerCase()) {
		throw new Error(
			`Abort: EIP-1967 impl ${beforeImpl} ≠ expected live ${EXPECTED_LIVE_IMPL} (intervening upgrade?)`,
		)
	}

	const liveImplDig = await codeSha256Hex(ethers, beforeImpl)
	const liveRewardDig = await codeSha256Hex(ethers, FORBIDDEN_REWARD_LIB)
	console.log('liveImpl', liveImplDig)
	console.log('liveOldRewardLib', liveRewardDig)
	if (liveImplDig.sha256 !== LIVE_IMPL_SHA256) {
		throw new Error(
			`Abort: live impl SHA-256 ${liveImplDig.sha256} ≠ baseline ${LIVE_IMPL_SHA256}`,
		)
	}
	if (liveRewardDig.sha256 !== LIVE_REWARD_LIB_SHA256) {
		throw new Error(
			`Abort: live RewardLib SHA-256 ${liveRewardDig.sha256} ≠ baseline ${LIVE_REWARD_LIB_SHA256}`,
		)
	}

	for (const [name, addr] of Object.entries(LIVE_LIBS_KEEP)) {
		const c = await ethers.provider.getCode(addr)
		if (!c || c === '0x') throw new Error(`Abort: live lib ${name} ${addr} has no code`)
	}

	await requireProxyAdmin(ethers, PROXY, deployer.address)

	const feeData = await ethers.provider.getFeeData()
	const gasPlan = planGasFees(feeData)

	const RewardLibFactory = await ethers.getContractFactory('ValidatorDepositRedeemRewardLib')
	const rewardLibBytecode = RewardLibFactory.bytecode
	if (!rewardLibBytecode || rewardLibBytecode === '0x') {
		throw new Error('Abort: empty RewardLib bytecode — run npm run compile first')
	}
	const rewardLibCreationSize = Math.floor((rewardLibBytecode.length - 2) / 2)
	console.log('Tx1 RewardLib creationBytecodeApprox', rewardLibCreationSize)

	try {
		const est1 = await ethers.provider.estimateGas({
			from: deployer.address,
			data: rewardLibBytecode,
		})
		console.log('Tx1 estimateGas', est1.toString())
		if (gasPlan.ceilingWei != null) {
			const worstFee = gasPlan.observedFeeWei ?? gasPlan.ceilingWei
			const estCost = est1 * worstFee
			console.log('Tx1 estimatedFeeCeilingCostWei', estCost.toString())
		}
	} catch (e: any) {
		if (doBroadcast) {
			throw new Error(
				`Abort: Tx1 estimateGas failed under broadcast gate (${e?.shortMessage || e?.message || e})`,
			)
		}
		console.warn('Tx1 estimateGas failed (dry-run non-fatal):', e?.shortMessage || e?.message || e)
	}

	let newRewardLib = ''
	if (doBroadcast) {
		const gas1 = optUint('GAS_LIMIT_TX1')
		const tx1 = await RewardLibFactory.deploy(
			mergeTxOverrides(gasPlan, gas1 != null ? { gasLimit: gas1 } : undefined),
		)
		await tx1.waitForDeployment()
		newRewardLib = await tx1.getAddress()
		console.log('Tx1 NEW RewardLib', newRewardLib)
	} else {
		newRewardLib = '0xNEW_REWARD_LIB_DRY_RUN'
		console.log('Tx1 DRY_RUN — would deploy NEW RewardLib (not sent)')
	}

	if (newRewardLib.toLowerCase() === FORBIDDEN_REWARD_LIB.toLowerCase()) {
		throw new Error('Abort: NEW RewardLib address equals FORBIDDEN old RewardLib')
	}

	if (doBroadcast && newRewardLib.toLowerCase() === FORBIDDEN_REWARD_LIB.toLowerCase()) {
		throw new Error('Abort: libraries still point at old RewardLib 0x22fBeEb…')
	}

	const statsLibAddr = LIVE_LIBS_KEEP.ValidatorDepositRedeemStatsLib
	const ImplFactory = await ethers.getContractFactory('ValidatorDepositRedeem', {
		libraries: doBroadcast
			? {
					...LIVE_LIBS_KEEP,
					ValidatorDepositRedeemRewardLib: newRewardLib,
				}
			: {
					...LIVE_LIBS_KEEP,
					// Dry-run only: materialize factory; broadcast path links NEW only.
					ValidatorDepositRedeemRewardLib: FORBIDDEN_REWARD_LIB,
				},
	})

	const implCreation = ImplFactory.bytecode
	const implCreationSize = Math.floor((implCreation.length - 2) / 2)
	console.log('Tx2 impl creationBytecodeApprox', implCreationSize)

	let newImpl = ''
	if (doBroadcast) {
		const gas2 = optUint('GAS_LIMIT_TX2')
		const impl = await ImplFactory.deploy(
			statsLibAddr,
			mergeTxOverrides(gasPlan, gas2 != null ? { gasLimit: gas2 } : undefined),
		)
		await impl.waitForDeployment()
		newImpl = await impl.getAddress()
		const dig = await codeSha256Hex(ethers, newImpl)
		console.log('Tx2 NEW impl', newImpl, dig)
		if (dig.size > EIP170_MAX) {
			throw new Error(`Abort: NEW impl runtime ${dig.size} > EIP-170 ${EIP170_MAX}`)
		}
		if (dig.size === 0) throw new Error('Abort: NEW impl has empty code')
	} else {
		newImpl = '0xNEW_IMPL_DRY_RUN'
		console.log(
			'Tx2 DRY_RUN — would deploy NEW impl linked ONLY to NEW RewardLib + 7 live libs (not sent)',
		)
		console.log(
			'NOTE: dry-run Hardhat link used old RewardLib placeholders solely to instantiate Factory; BROADCAST path links NEW only',
		)
	}

	if (doBroadcast) {
		const gas3 = optUint('GAS_LIMIT_TX3')
		const proxy = await ethers.getContractAt(
			['function upgradeToAndCall(address,bytes)', 'function admins(address) view returns (bool)'],
			PROXY,
			deployer,
		)
		const upgradeTx = await proxy.upgradeToAndCall!(
			newImpl,
			'0x',
			mergeTxOverrides(gasPlan, gas3 != null ? { gasLimit: gas3 } : undefined),
		)
		console.log('Tx3 upgradeToAndCall', upgradeTx.hash)
		const rc = await upgradeTx.wait()
		if (rc?.status !== 1) throw new Error('upgradeToAndCall failed')
		const afterSlot = await ethers.provider.getStorage(PROXY, EIP1967_IMPL_SLOT)
		const afterImpl = ethers.getAddress('0x' + afterSlot.slice(-40))
		if (afterImpl.toLowerCase() !== newImpl.toLowerCase()) {
			throw new Error(`Abort: post-upgrade impl ${afterImpl} ≠ ${newImpl}`)
		}
		console.log('verifiedImpl', afterImpl)
	} else {
		console.log(
			'Tx3 DRY_RUN — would upgradeToAndCall(NEW_IMPL, 0x); rollback target remains',
			EXPECTED_LIVE_IMPL,
		)
	}

	const outPath = path.join(
		process.cwd(),
		'deployments/conet-ValidatorDepositRedeem-cl-no-principal-reserve-upgrade.json',
	)
	const receipt = {
		network: 'conet',
		chainId: Number(net.chainId),
		mode: doBroadcast ? 'broadcast' : 'dry-run',
		proxy: PROXY,
		previousImplementation: beforeImpl,
		previousImplementationSha256: liveImplDig.sha256,
		forbiddenOldRewardLib: FORBIDDEN_REWARD_LIB,
		forbiddenOldRewardLibSha256: liveRewardDig.sha256,
		newRewardLib: doBroadcast ? newRewardLib : null,
		newImplementation: doBroadcast ? newImpl : null,
		librariesPlanned: {
			...LIVE_LIBS_KEEP,
			ValidatorDepositRedeemRewardLib: doBroadcast ? newRewardLib : 'NEW_FROM_TX1',
		},
		txOrder: ['Tx1 NEW RewardLib', 'Tx2 NEW impl (NEW RewardLib + 7 live)', 'Tx3 upgradeToAndCall'],
		auth: { method: 'admins(address)', skipAdminPrecheckAllowed: false },
		gas: {
			ceilingWei: gasPlan.ceilingWei?.toString() ?? null,
			observedFeeWei: gasPlan.observedFeeWei?.toString() ?? null,
			overridesApplied: Object.fromEntries(
				Object.entries(gasPlan.overrides).map(([k, v]) => [k, v.toString()]),
			),
		},
		broadcastGate: {
			ENABLE_MAINNET_BROADCAST: process.env.ENABLE_MAINNET_BROADCAST === '1',
			ENABLE_BROADCAST: process.env.ENABLE_BROADCAST === '1',
			CONFIRM_VDR_UPGRADE: process.env.CONFIRM_VDR_UPGRADE === 'YES',
			armed: doBroadcast,
		},
		rollbackImpl: EXPECTED_LIVE_IMPL,
		timestamp: new Date().toISOString(),
		notes: [
			'Default dry-run: no eth_sendTransaction',
			'NEVER link old RewardLib 0x22fBeEb… on broadcast path',
			'UI88-97B: debug.revertStrings=strip; admins fail-closed; gas ceiling enforced',
		],
	}
	fs.mkdirSync(path.dirname(outPath), { recursive: true })
	fs.writeFileSync(outPath, JSON.stringify(receipt, null, 2))
	console.log('wrote', outPath)
	if (!doBroadcast) {
		console.log(
			'HOLD: set ENABLE_MAINNET_BROADCAST=1 CONFIRM_VDR_UPGRADE=YES only after Codex/user authorize',
		)
	}
}

main().catch((e) => {
	console.error(e)
	process.exit(1)
})
