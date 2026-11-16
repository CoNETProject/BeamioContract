/**
 * UI88-97 — VDR rollback to live baseline impl (TxR).
 *
 * Default: DRY-RUN / no broadcast. Does NOT call eth_sendTransaction unless
 * ENABLE_BROADCAST=1 is set explicitly.
 *
 * Rollback target (live baseline from UI88-93 dual-RPC @ block 2179175):
 *   proxy.upgradeToAndCall(0x8Cc833854AA38009716F69c23706e3fb63F21A95, 0x)
 *
 * Usage:
 *   npx hardhat run scripts/rollbackVdrClNoPrincipalReserveConet.ts --network conet
 *
 * Env:
 *   VDR_PROXY              default 0xc71e246DD78B37C2fABc905D340932F28F503433
 *   ROLLBACK_IMPL          default LIVE_IMPL below
 *   ENABLE_BROADCAST=1     required to actually send
 *   SKIP_ADMIN_PRECHECK=1  skip admins(signer) view (not recommended)
 *
 * FORBIDDEN:
 *   - broadcast without ENABLE_BROADCAST=1
 *   - ENABLE_PAY / app-OTA paths
 */
import fs from 'fs'
import path from 'path'
import { network as networkModule } from 'hardhat'

const PROXY =
	process.env.VDR_PROXY?.trim() || '0xc71e246DD78B37C2fABc905D340932F28F503433'
const LIVE_IMPL = '0x8Cc833854AA38009716F69c23706e3fb63F21A95'
const ROLLBACK_IMPL = process.env.ROLLBACK_IMPL?.trim() || LIVE_IMPL
const EIP1967_IMPL_SLOT =
	'0x360894a13ba1a3210667c828492db98dca3e2076cc3735a920a3ca505d382bbc'
const EXPECTED_CHAIN_ID = 224422n

function broadcastEnabled(): boolean {
	return process.env.ENABLE_BROADCAST === '1'
}

async function main() {
	const { ethers } = await networkModule.connect()
	const [deployer] = await ethers.getSigners()
	const net = await ethers.provider.getNetwork()
	const dry = !broadcastEnabled()
	const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z')

	console.log('=== UI88-97 VDR rollback to baseline impl ===')
	console.log('deployer', deployer.address)
	console.log('proxy', PROXY)
	console.log('rollbackImpl', ROLLBACK_IMPL)
	console.log('chainId', net.chainId.toString())
	console.log('mode', dry ? 'DRY-RUN (no eth_sendTransaction)' : 'BROADCAST ENABLED')

	if (net.chainId !== EXPECTED_CHAIN_ID) {
		throw new Error(`Refuse: chainId ${net.chainId} !== ${EXPECTED_CHAIN_ID}`)
	}

	const beforeSlot = await ethers.provider.getStorage(PROXY, EIP1967_IMPL_SLOT)
	const beforeImpl = ethers.getAddress('0x' + beforeSlot.slice(-40))
	console.log('currentImpl', beforeImpl)

	const rollbackCode = await ethers.provider.getCode(ROLLBACK_IMPL)
	if (!rollbackCode || rollbackCode === '0x') {
		throw new Error(`Rollback impl has no code: ${ROLLBACK_IMPL}`)
	}
	console.log('rollbackImplRuntimeBytes', (rollbackCode.length - 2) / 2)

	if (process.env.SKIP_ADMIN_PRECHECK !== '1') {
		const adminView = await ethers.getContractAt(
			['function admins(address) view returns (bool)'],
			PROXY,
			deployer,
		)
		const isAdmin = await adminView.admins(deployer.address)
		console.log('admins(deployer)', isAdmin)
		if (!isAdmin && !dry) {
			throw new Error('deployer is not proxy admin — refuse broadcast rollback')
		}
		if (!isAdmin) {
			console.warn('WARN: deployer not admin — rollback Tx would fail; dry-run continues')
		}
	}

	if (beforeImpl.toLowerCase() === ROLLBACK_IMPL.toLowerCase()) {
		console.log('Already on rollback target — nothing to do')
	}

	if (dry) {
		console.log('--- DRY-RUN STOP before rollback send ---')
		console.log('Plan: proxy.upgradeToAndCall(', ROLLBACK_IMPL, ', 0x)')
		const outPath = path.join(
			process.cwd(),
			`deployments/conet-VDR-cl-no-principal-reserve-rollback-dryrun-${stamp}.json`,
		)
		fs.mkdirSync(path.dirname(outPath), { recursive: true })
		fs.writeFileSync(
			outPath,
			JSON.stringify(
				{
					stamp,
					mode: 'DRY_RUN',
					chainId: Number(net.chainId),
					proxy: PROXY,
					currentImpl: beforeImpl,
					rollbackImpl: ROLLBACK_IMPL,
					liveImplBaseline: LIVE_IMPL,
					broadcast: false,
					enableBroadcastGate: 'ENABLE_BROADCAST=1',
				},
				null,
				2,
			),
		)
		console.log('wrote', outPath)
		console.log('OK rollback dry-run — no transactions sent')
		return
	}

	console.log('BROADCAST: upgradeToAndCall → rollback impl')
	const proxy = await ethers.getContractAt(
		['function upgradeToAndCall(address,bytes)'],
		PROXY,
		deployer,
	)
	const tx = await proxy.upgradeToAndCall!(ROLLBACK_IMPL, '0x')
	console.log('rollback tx', tx.hash)
	const rc = await tx.wait()
	if (rc?.status !== 1) throw new Error('rollback upgradeToAndCall failed')

	const afterSlot = await ethers.provider.getStorage(PROXY, EIP1967_IMPL_SLOT)
	const afterImpl = ethers.getAddress('0x' + afterSlot.slice(-40))
	console.log('verifiedImpl', afterImpl)
	if (afterImpl.toLowerCase() !== ROLLBACK_IMPL.toLowerCase()) {
		throw new Error(`post-rollback impl mismatch: ${afterImpl} vs ${ROLLBACK_IMPL}`)
	}

	const outPath = path.join(
		process.cwd(),
		`deployments/conet-VDR-cl-no-principal-reserve-rollback-broadcast-${stamp}.json`,
	)
	fs.writeFileSync(
		outPath,
		JSON.stringify(
			{
				stamp,
				mode: 'BROADCAST',
				chainId: Number(net.chainId),
				proxy: PROXY,
				previousImplementation: beforeImpl,
				implementation: afterImpl,
				rollbackTx: tx.hash,
				broadcast: true,
			},
			null,
			2,
		),
	)
	console.log('wrote', outPath)
	console.log('OK rollback broadcast complete')
}

main().catch((e) => {
	console.error(e)
	process.exit(1)
})
