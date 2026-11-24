/**
 * Aave V3 helpers for the incident: the Pool and PoolConfigurator calls the scripts make, reserve configuration bits,
 * revert decoding with Aave's custom errors, and a mock price feed put in place with cheat codes.
 */
import {
  AbiCoder, Contract, Interface, MaxUint256, dataSlice, getAddress, solidityPackedKeccak256, toBeHex, toQuantity,
  zeroPadValue, type JsonRpcProvider,
} from "ethers";
import { sendAs } from "./tenderly.js";

export const poolI = new Interface([
  "function getReservesList() view returns (address[])",
  "function getConfiguration(address asset) view returns (uint256)",
  "function supply(address asset, uint256 amount, address onBehalfOf, uint16 referralCode)",
  "function borrow(address asset, uint256 amount, uint256 interestRateMode, uint16 referralCode, address onBehalfOf)",
  "function repay(address asset, uint256 amount, uint256 interestRateMode, address onBehalfOf) returns (uint256)",
  "function withdraw(address asset, uint256 amount, address to) returns (uint256)",
  "function liquidationCall(address collateralAsset, address debtAsset, address user, uint256 debtToCover, bool receiveAToken)",
  "function getUserAccountData(address user) view returns (uint256 totalCollateralBase, uint256 totalDebtBase, uint256 availableBorrowsBase, uint256 currentLiquidationThreshold, uint256 ltv, uint256 healthFactor)",
  "function getReserveData(address asset) view returns ((uint256 configuration, uint128 liquidityIndex, uint128 currentLiquidityRate, uint128 variableBorrowIndex, uint128 currentVariableBorrowRate, uint128 currentStableBorrowRate, uint40 lastUpdateTimestamp, uint16 id, address aTokenAddress, address stableDebtTokenAddress, address variableDebtTokenAddress, address interestRateStrategyAddress, uint128 accruedToTreasury, uint128 unbacked, uint128 isolationModeTotalDebt))",
  "function getVirtualUnderlyingBalance(address asset) view returns (uint128)",
]);

export const configuratorI = new Interface([
  "function setReserveFreeze(address asset, bool freeze)",
  "function setReserveLtvzero(address asset, bool ltvZero)",
  "function setBorrowCap(address asset, uint256 newBorrowCap)",
  "function setSupplyCap(address asset, uint256 newSupplyCap)",
  "function setReserveInterestRateData(address asset, bytes rateData)",
]);

export const erc20I = new Interface([
  "function approve(address spender, uint256 amount) returns (bool)",
  "function balanceOf(address owner) view returns (uint256)",
  "function totalSupply() view returns (uint256)",
  "function symbol() view returns (string)",
]);

/** Aave V3.x custom errors (Errors.sol) the scripts can hit, plus Solidity's Error(string) and Panic(uint256). */
const errorsI = new Interface([
  "error ReserveFrozen()", "error ReservePaused()", "error ReserveInactive()", "error InvalidFreezeState()",
  "error BorrowCapExceeded()", "error SupplyCapExceeded()", "error CollateralCannotCoverNewBorrow()",
  "error HealthFactorNotBelowThreshold()", "error HealthFactorLowerThanLiquidationThreshold()",
  "error NotEnoughAvailableUserBalance()", "error LtvValidationFailed()", "error CallerNotRiskOrPoolOrEmergencyAdmin()",
  "error CallerNotRiskOrPoolAdmin()", "error InvalidAmount()", "error UserInIsolationModeOrLtvZero()",
  "error CollateralCannotBeLiquidated()", "error SpecifiedCurrencyNotBorrowedByUser()", "error MustNotLeaveDust()",
  "error Error(string)", "error Panic(uint256)",
]);

/** The name of a revert: "ReserveFrozen", "Panic(0x11)", "Error(SafeERC20: ...)" or the 4-byte selector. */
export function decodeRevert(data: string): string {
  try {
    const e = errorsI.parseError(data);
    if (e?.name === "Error") return `Error(${e.args[0]})`;
    if (e?.name === "Panic") return `Panic(0x${(e.args[0] as bigint).toString(16)})`;
    if (e) return e.name;
  } catch {
    // unknown error
  }
  return data.length >= 10 ? data.slice(0, 10) : "revert without data";
}

const revertData = (err: unknown): string | undefined => {
  const e = err as { data?: unknown; error?: { data?: unknown }; info?: { error?: { data?: unknown } } };
  return [e.data, e.error?.data, e.info?.error?.data].find((d): d is string => typeof d === "string" && d.startsWith("0x"));
};

export interface Tx {
  from: string;
  to: string;
  data: string;
  value?: bigint;
  gas?: number;
}

/** eth_call on the latest block: null when the call would succeed, else the decoded revert. Changes nothing. */
export async function check(p: JsonRpcProvider, tx: Tx): Promise<string | null> {
  try {
    await p.send("eth_call", [{
      from: getAddress(tx.from), to: getAddress(tx.to), data: tx.data, gas: toQuantity(tx.gas ?? 8_000_000),
      ...(tx.value ? { value: toQuantity(tx.value) } : {}),
    }, "latest"]);
    return null;
  } catch (err) {
    const data = revertData(err);
    return data ? decodeRevert(data) : `revert (${(err as Error).message.slice(0, 80)})`;
  }
}

export interface Sent {
  ok: boolean;
  /** The decoded revert, or null when the transaction succeeded. */
  error: string | null;
  /** The transaction hash, when one was sent. */
  hash?: string;
  /** The block it landed in on the environment. */
  block?: number;
}

/**
 * Send a transaction as an impersonated sender and keep it on the environment. A transaction that would revert is
 * sent anyway, so the failed transaction is in the environment's history with its trace; its revert is decoded first.
 */
export async function send(p: JsonRpcProvider, tx: Tx): Promise<Sent> {
  const error = await check(p, tx);
  try {
    const { hash, receipt } = await sendAs(p, { ...tx, gas: tx.gas ?? 8_000_000 });
    const ok = receipt.status === 1;
    return { ok, error: ok ? null : (error ?? "reverted"), hash, block: receipt.blockNumber };
  } catch (err) {
    return { ok: false, error: error ?? (err as Error).message.slice(0, 120) };
  }
}

export const approveMax = (p: JsonRpcProvider, token: string, owner: string, spender: string) =>
  sendAs(p, { from: owner, to: token, data: erc20I.encodeFunctionData("approve", [spender, MaxUint256]) });

// ---- reserve configuration bits (ReserveConfiguration.sol) -------------------------------------

const bit = (config: bigint, n: number): boolean => ((config >> BigInt(n)) & 1n) === 1n;
export const isActive = (config: bigint): boolean => bit(config, 56);
export const isFrozen = (config: bigint): boolean => bit(config, 57);
export const isPaused = (config: bigint): boolean => bit(config, 60);
/** Loan to value in basis points: 0 means the asset gives no borrow power. */
export const ltvOf = (config: bigint): number => Number(config & 0xffffn);

export async function configOf(p: JsonRpcProvider, pool: string, asset: string): Promise<bigint> {
  const [config] = poolI.decodeFunctionResult("getConfiguration", await p.call({
    to: pool, data: poolI.encodeFunctionData("getConfiguration", [asset]),
  }));
  return BigInt(config);
}

// ---- reads ---------------------------------------------------------------------------------------

export interface AccountData {
  /** USD, Aave's base currency with 8 decimals turned into a number. */
  collateral: number;
  debt: number;
  available: number;
  healthFactor: number;
}

export async function accountOf(p: JsonRpcProvider, pool: string, user: string): Promise<AccountData> {
  const d = await new Contract(pool, poolI, p).getUserAccountData(user);
  const hf = d.healthFactor as bigint;
  return {
    collateral: Number(d.totalCollateralBase) / 1e8,
    debt: Number(d.totalDebtBase) / 1e8,
    available: Number(d.availableBorrowsBase) / 1e8,
    healthFactor: hf === MaxUint256 ? Infinity : Number(hf) / 1e18,
  };
}

export interface ReserveState {
  aToken: string;
  variableDebtToken: string;
  /** Underlying held by the pool, what suppliers can withdraw now. */
  liquidity: bigint;
  debt: bigint;
  /** Borrowed share of the reserve, in percent. */
  utilization: number;
  /** Variable borrow rate, in percent a year. */
  borrowRate: number;
}

export async function reserveOf(p: JsonRpcProvider, pool: string, asset: string): Promise<ReserveState> {
  const c = new Contract(pool, poolI, p);
  const rd = await c.getReserveData(asset);
  const liquidity = BigInt(await c.getVirtualUnderlyingBalance(asset));
  const debt = BigInt(await new Contract(rd.variableDebtTokenAddress, erc20I, p).totalSupply());
  return {
    aToken: getAddress(rd.aTokenAddress),
    variableDebtToken: getAddress(rd.variableDebtTokenAddress),
    liquidity,
    debt,
    utilization: debt + liquidity === 0n ? 0 : Number((debt * 10_000n) / (debt + liquidity)) / 100,
    borrowRate: Number(rd.currentVariableBorrowRate) / 1e25,
  };
}

export const priceOf = async (p: JsonRpcProvider, oracle: string, asset: string): Promise<bigint> =>
  BigInt(await new Contract(oracle, ["function getAssetPrice(address) view returns (uint256)"], p).getAssetPrice(asset));

/** Interest rate data the way the default strategy (V3.2+) takes it: optimal usage, base, slope1, slope2 in bps. */
export const rateData = (optimal: number, base: number, slope1: number, slope2: number): string =>
  AbiCoder.defaultAbiCoder().encode(["tuple(uint16,uint32,uint32,uint32)"], [[optimal, base, slope1, slope2]]);

// ---- mock price feed -----------------------------------------------------------------------------------------

/** Where the mock feed goes. Its code returns storage slot 0 for any call, so latestAnswer() is the price in slot 0. */
export const MOCK_FEED = getAddress("0x000000000000000000000000000000000000feed");
const MOCK_CODE = "0x5f5460005260206000f3"; // PUSH0 SLOAD PUSH1 0 MSTORE PUSH1 32 PUSH1 0 RETURN
const word = (v: bigint): string => zeroPadValue(toBeHex(v), 32);

/** Install the mock with tenderly_setCode, set its price, and point AaveOracle's source for `asset` at it. */
export async function mockPrice(p: JsonRpcProvider, oracle: string, asset: string, price8: bigint): Promise<void> {
  const o = new Contract(oracle, ["function getSourceOfAsset(address) view returns (address)"], p);
  const current = getAddress(await o.getSourceOfAsset(asset));
  if (current !== MOCK_FEED) {
    // AaveOracle keeps `mapping(address => address) assetsSources` in slot 0.
    const slot = solidityPackedKeccak256(["uint256", "uint256"], [BigInt(asset), 0n]);
    const held = await p.getStorage(oracle, slot);
    if (getAddress(dataSlice(held, 12)) !== current) throw new Error("AaveOracle's storage layout changed");
    await p.send("tenderly_setCode", [MOCK_FEED, MOCK_CODE]);
    await p.send("tenderly_setStorageAt", [oracle, slot, zeroPadValue(MOCK_FEED, 32)]);
  }
  await p.send("tenderly_setStorageAt", [MOCK_FEED, word(0n), word(price8)]);
}
