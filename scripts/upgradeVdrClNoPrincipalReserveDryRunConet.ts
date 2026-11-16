/**
 * UI88-97B dry-run / precheck only — never eth_sendTransaction.
 *
 * Auth: admins(address) fail-closed (SKIP_ADMIN_PRECHECK removed).
 * Gas: fee-rate + ceiling plan logged; no broadcast.
 *
 *   npx hardhat run scripts/upgradeVdrClNoPrincipalReserveDryRunConet.ts --network conet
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
	planGasFees,
	requireProxyAdmin,
} from './vdrClNoPrincipalReserveShared.js'

const PROXY = process.env.VDR_PROXY?.trim() || VDR_PROXY_DEFAULT
const EXPECTED_LIVE_IMPL =
	process.env.VDR_EXPECTED_IMPL?.trim() || VDR_LIVE_IMPL_DEFAULT
const FORBIDDEN_REWARD_LIB =
	process.env.VDR_FORBIDDEN_REWARD_LIB?.trim() || VDR_FORBIDDEN_REWARD_LIB

async function codeDigest(
	ethers: Awaited<ReturnType<typeof networkModule.connect>>['ethers'],
	addr: string,
) {
	const crypto = await import('crypto')
	const code = await ethers.provider.getCode(addr)
	const hex = code.startsWith('0x') ? code.slice(2) : code
	const buf = Buffer.from(hex, 'hex')
	return { size: buf.length, sha256: crypto.createHash('sha256').update(buf).digest('hex') }
}

async function main() {
	const { ethers } = await networkModule.connect()
	const [deployer] = await ethers.getSigners()
	const net = await ethers.provider.getNetwork()

	console.log('=== ENG-UI88-97B VDR dry-run / precheck (no broadcast) ===')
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

	const slot = await ethers.provider.getStorage(PROXY, EIP1967_IMPL_SLOT)
	const currentImpl = ethers.getAddress('0x' + slot.slice(-40))
	console.log('currentImpl', currentImpl)
	if (currentImpl.toLowerCase() !== EXPECTED_LIVE_IMPL.toLowerCase()) {
		throw new Error(
			`Abort: EIP-1967 impl ${currentImpl} ≠ expected ${EXPECTED_LIVE_IMPL}`,
		)
	}

	const liveImplDig = await codeDigest(ethers, currentImpl)
	const liveRewardDig = await codeDigest(ethers, FORBIDDEN_REWARD_LIB)
	console.log('liveImpl', liveImplDig)
	console.log('liveOldRewardLib', liveRewardDig)

	for (const [name, addr] of Object.entries(LIVE_LIBS_KEEP)) {
		const c = await ethers.provider.getCode(addr)
		if (!c || c === '0x') throw new Error(`Abort: live lib ${name} ${addr} has no code`)
		console.log('liveLibOk', name, addr)
	}

	await requireProxyAdmin(ethers, PROXY, deployer.address)

	const feeData = await ethers.provider.getFeeData()
	const gasPlan = planGasFees(feeData)
	console.log('gasPlan', {
		ceilingWei: gasPlan.ceilingWei?.toString() ?? null,
		observedFeeWei: gasPlan.observedFeeWei?.toString() ?? null,
		overrides: Object.fromEntries(
			Object.entries(gasPlan.overrides).map(([k, v]) => [k, v.toString()]),
		),
	})

	const RewardLibFactory = await ethers.getContractFactory('ValidatorDepositRedeemRewardLib')
	const rewardLibBytecode = RewardLibFactory.bytecode
	if (!rewardLibBytecode || rewardLibBytecode === '0x') {
		throw new Error('Abort: empty RewardLib bytecode — npm run compile first')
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
			const worst = gasPlan.observedFeeWei ?? gasPlan.ceilingWei
			console.log('Tx1 estimatedFeeCeilingCostWei', (est1 * worst).toString())
		}
	} catch (e: any) {
		console.warn('Tx1 estimateGas failed (non-fatal dry-run):', e?.shortMessage || e?.message || e)
	}

	const ImplFactory = await ethers.getContractFactory('ValidatorDepositRedeem', {
		libraries: {
			...LIVE_LIBS_KEEP,
			ValidatorDepositRedeemRewardLib: FORBIDDEN_REWARD_LIB,
		},
	})
	const implCreationSize = Math.floor((ImplFactory.bytecode.length - 2) / 2)
	console.log('Tx2 impl creationBytecodeApprox', implCreationSize)
	console.log(
		'NOTE: dry-run Factory uses old RewardLib only to materialize bytecode; broadcast links NEW only',
	)
	console.log('EIP-170 max runtime', EIP170_MAX)

	const outPath = path.join(
		process.cwd(),
		'deployments/conet-ValidatorDepositRedeem-cl-no-principal-reserve-dry-run.json',
	)
	const receipt = {
		network: 'conet',
		chainId: Number(net.chainId),
		mode: 'dry-run',
		proxy: PROXY,
		currentImplementation: currentImpl,
		forbiddenOldRewardLib: FORBIDDEN_REWARD_LIB,
		liveImplDigest: liveImplDig,
		liveOldRewardLibDigest: liveRewardDig,
		librariesKeep: LIVE_LIBS_KEEP,
		auth: { method: 'admins(address)', skipAdminPrecheckAllowed: false },
		gas: {
			ceilingWei: gasPlan.ceilingWei?.toString() ?? null,
			observedFeeWei: gasPlan.observedFeeWei?.toString() ?? null,
			overrides: Object.fromEntries(
				Object.entries(gasPlan.overrides).map(([k, v]) => [k, v.toString()]),
			),
		},
		txOrderPlanned: [
			'Tx1 NEW RewardLib',
			'Tx2 NEW impl (NEW RewardLib + 7 live)',
			'Tx3 upgradeToAndCall',
		],
		broadcast: false,
		timestamp: new Date().toISOString(),
	}
	fs.mkdirSync(path.dirname(outPath), { recursive: true })
	fs.writeFileSync(outPath, JSON.stringify(receipt, null, 2))
	console.log('wrote', outPath)
	console.log('DRY_RUN complete — no eth_sendTransaction')
}

main().catch((e) => {
	console.error(e)
	process.exit(1)
})
