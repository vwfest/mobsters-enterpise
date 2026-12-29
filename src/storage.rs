use soroban_sdk::{contracttype, Address, Env, Vec};

use crate::errors::Error;
use crate::types::{Enterprise, GameConfig, IntelSource, ScoutIntel};

/// Minimum ledger threshold before extending instance storage TTL (~7 days at 5s/ledger).
const INSTANCE_TTL_THRESHOLD: u32 = 120_960;
/// Target TTL extension for instance storage (~30 days at 5s/ledger).
const INSTANCE_TTL_EXTEND_TO: u32 = 518_400;

/// Minimum ledger threshold before extending persistent entry TTL (~7 days).
const PERSISTENT_TTL_THRESHOLD: u32 = 120_960;
/// Target TTL extension for persistent entries (~30 days).
const PERSISTENT_TTL_EXTEND_TO: u32 = 518_400;

/// Storage keys partitioned cleanly across instance, persistent, and temporary Soroban storage.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum DataKey {
    /// Global `GameConfig` stored in instance storage.
    Config,
    /// Reentrancy lock flag stored in temporary storage during external token transfers.
    ReentrancyLock,
    /// Per-round player or Bot Thief enterprise stored in persistent storage: `(round_id, owner)`.
    Enterprise(u32, Address),
    /// Ordered list of enterprise addresses participating in `round_id` (persistent).
    EnterpriseList(u32),
    /// Fog-of-war revealed intelligence stored per `(round_id, viewer, target)` (persistent).
    Intel(u32, Address, Address),
}

/// Extends the contract instance TTL so config and code remain live across multi-round play.
pub fn bump_instance_ttl(env: &Env) {
    env.storage()
        .instance()
        .extend_ttl(INSTANCE_TTL_THRESHOLD, INSTANCE_TTL_EXTEND_TO);
}

/// Extends a persistent key's TTL.
fn bump_persistent_key(env: &Env, key: &DataKey) {
    env.storage()
        .persistent()
        .extend_ttl(key, PERSISTENT_TTL_THRESHOLD, PERSISTENT_TTL_EXTEND_TO);
}

/// Returns true if the contract has already been initialized.
pub fn is_initialized(env: &Env) -> bool {
    env.storage().instance().has(&DataKey::Config)
}

/// Loads the global `GameConfig` or returns `Error::NotInitialized`.
pub fn read_config(env: &Env) -> Result<GameConfig, Error> {
    env.storage()
        .instance()
        .get(&DataKey::Config)
        .ok_or(Error::NotInitialized)
}

/// Persists the global `GameConfig` and refreshes instance TTL.
pub fn write_config(env: &Env, config: &GameConfig) {
    env.storage().instance().set(&DataKey::Config, config);
    bump_instance_ttl(env);
}

/// Checks whether an enterprise exists for `(round_id, owner)`.
pub fn has_enterprise(env: &Env, round_id: u32, owner: &Address) -> bool {
    env.storage()
        .persistent()
        .has(&DataKey::Enterprise(round_id, owner.clone()))
}

/// Loads an enterprise for `(round_id, owner)` or returns `Error::EnterpriseNotFound`.
pub fn read_enterprise(env: &Env, round_id: u32, owner: &Address) -> Result<Enterprise, Error> {
    let key = DataKey::Enterprise(round_id, owner.clone());
    env.storage()
        .persistent()
        .get(&key)
        .ok_or(Error::EnterpriseNotFound)
}

/// Saves an enterprise for `(round_id, owner)` and refreshes its persistent TTL.
pub fn write_enterprise(env: &Env, enterprise: &Enterprise) {
    let key = DataKey::Enterprise(enterprise.round_id, enterprise.owner.clone());
    env.storage().persistent().set(&key, enterprise);
    bump_persistent_key(env, &key);
}

/// Reads the list of enterprise addresses registered in `round_id`.
pub fn read_enterprise_list(env: &Env, round_id: u32) -> Vec<Address> {
    let key = DataKey::EnterpriseList(round_id);
    env.storage()
        .persistent()
        .get(&key)
        .unwrap_or_else(|| Vec::new(env))
}

/// Appends `owner` to the round's enterprise directory and refreshes TTL.
pub fn append_enterprise_list(env: &Env, round_id: u32, owner: &Address) {
    let key = DataKey::EnterpriseList(round_id);
    let mut list = read_enterprise_list(env, round_id);
    list.push_back(owner.clone());
    env.storage().persistent().set(&key, &list);
    bump_persistent_key(env, &key);
}

/// Fixed-size wrapper around `ScoutIntel` so Soroban's write footprint AND exact
/// write-byte resource estimate are 100% identical across scout success and failure branches.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
struct StoredIntel {
    revealed: bool,
    intel: ScoutIntel,
}

/// Reads revealed fog-of-war intel for `(round_id, viewer, target)`, if any.
pub fn read_intel(
    env: &Env,
    round_id: u32,
    viewer: &Address,
    target: &Address,
) -> Option<ScoutIntel> {
    let key = DataKey::Intel(round_id, viewer.clone(), target.clone());
    env.storage()
        .persistent()
        .get::<_, StoredIntel>(&key)
        .and_then(|s| if s.revealed { Some(s.intel) } else { None })
}

/// Stores revealed fog-of-war intel for `(round_id, viewer, target)` and refreshes TTL.
pub fn write_intel(env: &Env, round_id: u32, viewer: &Address, intel: &ScoutIntel) {
    let key = DataKey::Intel(round_id, viewer.clone(), intel.target.clone());
    let wrapped = StoredIntel {
        revealed: true,
        intel: intel.clone(),
    };
    env.storage().persistent().set(&key, &wrapped);
    bump_persistent_key(env, &key);
}

/// Writes a fixed-size unrevealed placeholder (or preserves existing intel) so Soroban's
/// write footprint and byte-write budget are identical across scout success & failure.
pub fn touch_intel_footprint(
    env: &Env,
    round_id: u32,
    viewer: &Address,
    target: &Address,
) {
    let key = DataKey::Intel(round_id, viewer.clone(), target.clone());
    let wrapped = match read_intel(env, round_id, viewer, target) {
        Some(existing) => StoredIntel {
            revealed: true,
            intel: existing,
        },
        None => StoredIntel {
            revealed: false,
            intel: ScoutIntel {
                target: target.clone(),
                defense_power: 0,
                cash: 0,
                revealed_at_ts: 0,
                source: IntelSource::Scout,
            },
        },
    };
    env.storage().persistent().set(&key, &wrapped);
    bump_persistent_key(env, &key);
}

/// Acquires the temporary-storage reentrancy guard before any external token interaction.
pub fn acquire_reentrancy_guard(env: &Env) -> Result<(), Error> {
    if env
        .storage()
        .temporary()
        .get::<_, bool>(&DataKey::ReentrancyLock)
        .unwrap_or(false)
    {
        return Err(Error::Reentrancy);
    }
    env.storage()
        .temporary()
        .set(&DataKey::ReentrancyLock, &true);
    Ok(())
}

/// Releases the temporary-storage reentrancy guard after the external interaction finishes.
pub fn release_reentrancy_guard(env: &Env) {
    env.storage().temporary().remove(&DataKey::ReentrancyLock);
}
