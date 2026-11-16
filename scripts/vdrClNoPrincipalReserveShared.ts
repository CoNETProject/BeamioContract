/**
 * Shared auth + gas ceiling for VDR CL no-principal-reserve upgrade / dry-run / rollback.
 * Live proxy auth is `admins(address)` (not Ownable `owner()`).
 * SKIP_ADMIN_PRECHECK is intentionally unsupported — precheck is mandatory.
 */
import type { FeeData } from 'ethers'

export const VDR_PROXY_DEFAULT = '0xc71e246DD78B37C2fABc905D340932F28F503433'
export const VDR_LIVE_IMPL_DEFAULT = '0x8Cc833854AA38009716F69c23706e3fb63F21A95'
export const VDR_FORBIDDEN_REWARD_LIB = '0x22fBeEb15976fb18ce0c1c8aA971bbF6C17560d5'
export const EIP1967_IMPL_SLOT =
	'0x360894a13ba1a3210667c828492db98dca3e2076cc3735a920a3ca505d382bbc'
export const EIP170_MAX = 24576
export const EXPECTED_CHAIN_ID = 224422n

export const LIVE_LIBS_KEEP = {
	ValidatorDepositRedeemAllocLib: '0xB94bcB09BB536aFF22553ef565BA1a4a72Fb2ADB',
	ValidatorDepositRedeemBundleLib: '0x8E7e69b20E7ab8f9A674CCC6b6EEA669C2FEdC68',
	ValidatorDepositRedeemDepositLib: '0x58c3220792216C9713389091118c7962B5192198',
	ValidatorDepositRedeemExitLib: '0x2E07F8b0a99136F2D8497eBDC774ED66E719CAC0',
	ValidatorDepositRedeemReleaseLib: '0x1cB79435B5c8D118AA3d22C04833aef9E7a400d1',
	ValidatorDepositRedeemStatsLib: '0x4f86C913efe79686D029374B2E782bf0a4fa3676',
	ValidatorDepositRedeemTransferLib: '0xc3E1A0F07124cc2f3dBb892165835051B2d85FbE',
} as const

const GWEI = 1_000_000_000n

export type GasFeePlan = {
	maxFeePerGas?: bigint
	maxPriorityFeePerGas?: bigint
	gasPrice?: bigint
	ceilingWei: bigint | null
	observedFeeWei: bigint | null
	overrides: {
		maxFeePerGas?: bigint
		maxPriorityFeePerGas?: bigint
		gasPrice?: bigint
		gasLimit?: bigint
	}
}

export function optUint(name: string): bigint | undefined {
	const v = process.env[name]?.trim()
	if (!v) return undefined
	return BigInt(v)
}

export function gweiEnvToWei(name: string): bigint | undefined {
	const v = process.env[name]?.trim()
	if (!v) return undefined
	return BigInt(v) * GWEI
}

/** Upgrade / dry-run broadcast requires both knobs (ENABLE_BROADCAST alone is insufficient). */
export function upgradeBroadcastEnabled(): boolean {
	const enable =
		process.env.ENABLE_MAINNET_BROADCAST === '1' || process.env.ENABLE_BROADCAST === '1'
	return enable && process.env.CONFIRM_VDR_UPGRADE === 'YES'
}

export function rollbackBroadcastEnabled(): boolean {
	const enable =
		process.env.ENABLE_MAINNET_BROADCAST === '1' || process.env.ENABLE_BROADCAST === '1'
	return enable && process.env.CONFIRM_VDR_ROLLBACK === 'YES'
}

/**
 * Fail-closed admin precheck. Read errors abort; false aborts.
 * Env SKIP_ADMIN_PRECHECK is ignored / refused if set.
 */
export async function requireProxyAdmin(
	ethers: any,
	proxy: string,
	deployerAddress: string,
): Promise<void> {
	if (process.env.SKIP_ADMIN_PRECHECK === '1') {
		throw new Error(
			'Abort: SKIP_ADMIN_PRECHECK is removed — admins(deployer) precheck is mandatory',
		)
	}
	const adminView = await ethers.getContractAt(
		['function admins(address) view returns (bool)'],
		proxy,
	)
	let isAdmin: boolean
	try {
		isAdmin = await adminView.admins(deployerAddress)
	} catch (e: any) {
		throw new Error(
			`Abort: admins(${deployerAddress}) read failed — refuse continue (${e?.shortMessage || e?.message || e})`,
		)
	}
	console.log('admins(deployer)', isAdmin)
	if (!isAdmin) {
		throw new Error(
			`Abort: deployer ${deployerAddress} is not proxy admin (admins=false) — refuse upgrade/rollback`,
		)
	}
}

/**
 * Fee-rate + ceiling precheck. Applies env caps to tx overrides.
 * Ceiling: GAS_CAP_WEI, or MAX_FEE_GWEI (as wei). Observed fee must be ≤ ceiling before broadcast.
 */
export function planGasFees(feeData: FeeData, gasLimitEnv?: string): GasFeePlan {
	const maxFeeCap = gweiEnvToWei('MAX_FEE_GWEI')
	const maxPriorityCap = gweiEnvToWei('MAX_PRIORITY_FEE_GWEI')
	const gasCapWei = optUint('GAS_CAP_WEI') ?? maxFeeCap ?? null

	const observed =
		feeData.maxFeePerGas ?? feeData.gasPrice ?? null

	if (gasCapWei != null && observed != null && observed > gasCapWei) {
		throw new Error(
			`Abort: observed fee ${observed} wei exceeds ceiling ${gasCapWei} wei (GAS_CAP_WEI / MAX_FEE_GWEI)`,
		)
	}

	const overrides: GasFeePlan['overrides'] = {}
	if (feeData.maxFeePerGas != null || maxFeeCap != null) {
		let maxFee = feeData.maxFeePerGas ?? undefined
		if (maxFee != null && maxFeeCap != null && maxFee > maxFeeCap) {
			throw new Error(`Abort: maxFeePerGas ${maxFee} > MAX_FEE_GWEI cap ${maxFeeCap}`)
		}
		if (maxFeeCap != null) {
			maxFee = maxFee != null && maxFee < maxFeeCap ? maxFee : maxFeeCap
		}
		if (maxFee != null) overrides.maxFeePerGas = maxFee
	} else if (feeData.gasPrice != null || gasCapWei != null) {
		let gp = feeData.gasPrice ?? undefined
		if (gp != null && gasCapWei != null && gp > gasCapWei) {
			throw new Error(`Abort: gasPrice ${gp} > GAS_CAP_WEI ${gasCapWei}`)
		}
		if (gasCapWei != null) {
			gp = gp != null && gp < gasCapWei ? gp : gasCapWei
		}
		if (gp != null) overrides.gasPrice = gp
	}

	if (feeData.maxPriorityFeePerGas != null || maxPriorityCap != null) {
		let tip = feeData.maxPriorityFeePerGas ?? undefined
		if (tip != null && maxPriorityCap != null && tip > maxPriorityCap) {
			throw new Error(
				`Abort: maxPriorityFeePerGas ${tip} > MAX_PRIORITY_FEE_GWEI cap ${maxPriorityCap}`,
			)
		}
		if (maxPriorityCap != null) {
			tip = tip != null && tip < maxPriorityCap ? tip : maxPriorityCap
		}
		if (tip != null) overrides.maxPriorityFeePerGas = tip
	}

	if (gasLimitEnv) {
		const gl = optUint(gasLimitEnv)
		if (gl != null) overrides.gasLimit = gl
	}

	console.log('gasFeePlan', {
		observedFeeWei: observed?.toString() ?? null,
		ceilingWei: gasCapWei?.toString() ?? null,
		maxFeePerGas: overrides.maxFeePerGas?.toString() ?? null,
		maxPriorityFeePerGas: overrides.maxPriorityFeePerGas?.toString() ?? null,
		gasPrice: overrides.gasPrice?.toString() ?? null,
		gasLimit: overrides.gasLimit?.toString() ?? null,
	})

	return {
		maxFeePerGas: overrides.maxFeePerGas,
		maxPriorityFeePerGas: overrides.maxPriorityFeePerGas,
		gasPrice: overrides.gasPrice,
		ceilingWei: gasCapWei,
		observedFeeWei: observed,
		overrides,
	}
}

export function mergeTxOverrides(
	plan: GasFeePlan,
	extra?: { gasLimit?: bigint },
): Record<string, bigint> {
	const out: Record<string, bigint> = { ...plan.overrides }
	if (extra?.gasLimit != null) out.gasLimit = extra.gasLimit
	return out
}
