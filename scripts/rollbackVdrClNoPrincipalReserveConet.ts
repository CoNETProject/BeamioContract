/**
 * UI88-97B rollback — restore VDR proxy to live OLD impl `0x8Cc833…`.
 *
 * Default = dry-run. Broadcast requires BOTH:
 *   ENABLE_MAINNET_BROADCAST=1 (or ENABLE_BROADCAST=1)
 *   CONFIRM_VDR_ROLLBACK=YES
 *
 * Auth: admins(address) fail-closed (SKIP_ADMIN_PRECHECK removed).
 * Gas: fee-rate + ceiling via shared planGasFees / mergeTxOverrides.
 *
 *   npx hardhat run scripts/rollbackVdrClNoPrincipalReserveConet.ts --network conet
 */
import fs from 'fs'
import path from 'path'
import { network as networkModule } from 'hardhat'
import {
	EIP1967_IMPL_SLOT,
	EXPECTED_CHAIN_ID,
	VDR_LIVE_IMPL_DEFAULT,
	VDR_PROXY_DEFAULT,
	mergeTxOverrides,
	optUint,
	planGasFees,
	requireProxyAdmin,
	rollbackBroadcastEnabled,
} from './vdrClNoPrincipalReserveShared.js'

const PROXY = process.env.VDR_PROXY?.trim() || VDR_PROXY_DEFAULT
const ROLLBACK_IMPL =
	process.env.VDR_ROLLBACK_IMPL?.trim() || VDR_LIVE_IMPL_DEFAULT

async function main() {
	const { ethers } = await networkModule.connect()
	const [deployer] = await ethers.getSigners()
	const net = await ethers.provider.getNetwork()
	const doBroadcast = rollbackBroadcastEnabled()

	console.log('=== ENG-UI88-97B VDR rollback to live OLD impl ===')
	console.log('mode', doBroadcast ? 'BROADCAST' : 'DRY_RUN (default)')
	console.log('deployer', deployer.address)
	console.log('proxy', PROXY)
	console.log('rollbackImpl', ROLLBACK_IMPL)
	console.log('chainId', net.chainId.toString())

	if (net.chainId !== EXPECTED_CHAIN_ID) {
		throw new Error(`Abort: chainId ${net.chainId} ≠ ${EXPECTED_CHAIN_ID}`)
	}

	const slot = await ethers.provider.getStorage(PROXY, EIP1967_IMPL_SLOT)
	const currentImpl = ethers.getAddress('0x' + slot.slice(-40))
	console.log('currentImpl', currentImpl)

	const rollbackCode = await ethers.provider.getCode(ROLLBACK_IMPL)
	if (!rollbackCode || rollbackCode === '0x') {
		throw new Error(`Abort: rollback impl ${ROLLBACK_IMPL} has no code`)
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

	if (currentImpl.toLowerCase() === ROLLBACK_IMPL.toLowerCase()) {
		console.log('alreadyAtRollbackTarget — no upgrade needed')
	} else if (doBroadcast) {
		const gasLimit = optUint('GAS_LIMIT_ROLLBACK')
		const proxy = await ethers.getContractAt(
			['function upgradeToAndCall(address,bytes)'],
			PROXY,
			deployer,
		)
		const tx = await proxy.upgradeToAndCall!(
			ROLLBACK_IMPL,
			'0x',
			mergeTxOverrides(gasPlan, gasLimit != null ? { gasLimit } : undefined),
		)
		console.log('rollbackTx', tx.hash)
		const rc = await tx.wait()
		if (rc?.status !== 1) throw new Error('rollback upgradeToAndCall failed')
		const afterSlot = await ethers.provider.getStorage(PROXY, EIP1967_IMPL_SLOT)
		const afterImpl = ethers.getAddress('0x' + afterSlot.slice(-40))
		if (afterImpl.toLowerCase() !== ROLLBACK_IMPL.toLowerCase()) {
			throw new Error(`Abort: post-rollback impl ${afterImpl} ≠ ${ROLLBACK_IMPL}`)
		}
		console.log('verifiedImpl', afterImpl)
	} else {
		console.log(
			'DRY_RUN — would upgradeToAndCall(',
			ROLLBACK_IMPL,
			', 0x); not sent',
		)
	}

	const outPath = path.join(
		process.cwd(),
		'deployments/conet-ValidatorDepositRedeem-cl-no-principal-reserve-rollback.json',
	)
	const receipt = {
		network: 'conet',
		chainId: Number(net.chainId),
		mode: doBroadcast ? 'broadcast' : 'dry-run',
		proxy: PROXY,
		previousImplementation: currentImpl,
		rollbackImplementation: ROLLBACK_IMPL,
		auth: { method: 'admins(address)', skipAdminPrecheckAllowed: false },
		gas: {
			ceilingWei: gasPlan.ceilingWei?.toString() ?? null,
			observedFeeWei: gasPlan.observedFeeWei?.toString() ?? null,
			overrides: Object.fromEntries(
				Object.entries(gasPlan.overrides).map(([k, v]) => [k, v.toString()]),
			),
		},
		broadcastGate: {
			ENABLE_MAINNET_BROADCAST: process.env.ENABLE_MAINNET_BROADCAST === '1',
			ENABLE_BROADCAST: process.env.ENABLE_BROADCAST === '1',
			CONFIRM_VDR_ROLLBACK: process.env.CONFIRM_VDR_ROLLBACK === 'YES',
			armed: doBroadcast,
		},
		timestamp: new Date().toISOString(),
	}
	fs.mkdirSync(path.dirname(outPath), { recursive: true })
	fs.writeFileSync(outPath, JSON.stringify(receipt, null, 2))
	console.log('wrote', outPath)
	if (!doBroadcast) {
		console.log(
			'HOLD: set ENABLE_MAINNET_BROADCAST=1 CONFIRM_VDR_ROLLBACK=YES only after authorize',
		)
	}
}

main().catch((e) => {
	console.error(e)
	process.exit(1)
})
