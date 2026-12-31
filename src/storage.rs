use soroban_sdk::{contracttype, Address, Env, Vec};

use crate::errors::Error;
use crate::types::{
    Enterprise, GameConfig, IntelSource, PendingRevenge, RoundJackpotSnapshot, ScoutIntel,
    TierLeaderEntry,
};

const INSTANCE_TTL_THRESHOLD: u32 = 17_280;
const INSTANCE_TTL_BUMP: u32 = 172_800;
const PERSISTENT_TTL_THRESHOLD: u32 = 17_280;
const PERSISTENT_TTL_BUMP: u32 = 172_800;

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum DataKey {
    Config,
    ReentrancyLock,
    Enterprise(u32, Address),
    EnterpriseList(u32),
    /// Total enterprises registered in `round_id` for O(1) paginated storage.
    EnterpriseCount(u32),
    /// Fixed-size 64-address page `(round_id, page_idx)` preventing unbounded entry growth DoS.
    EnterprisePage(u32, u32),
    Intel(u32, Address, Address),
    /// Per-(round_id, attacker, defender) last attack timestamp for 1-hour cooldown.
    AttackCooldown(u32, Address, Address),
    /// Per-(round_id, victim) bounded Vec<PendingRevenge>.
    PendingRevenges(u32, Address),
    /// Per-(round_id, tier 1..=5) bounded Vec<TierLeaderEntry> sorted desc by strategy_score.
    TierLeaderboard(u32, u32),
    /// Immutable jackpot snapshot for a finalized round_id.
    RoundSnapshot(u32),
    /// Replay-protection flag for jackpot winner claims: (round_id, winner) -> bool.
    JackpotClaimed(u32, Address),
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
struct StoredIntel {
    revealed: bool,
    intel: ScoutIntel,
}

pub fn bump_instance(env: &Env) {
    env.storage()
        .instance()
        .extend_ttl(INSTANCE_TTL_THRESHOLD, INSTANCE_TTL_BUMP);
}

pub fn bump_persistent_key(env: &Env, key: &DataKey) {
    env.storage()
        .persistent()
        .extend_ttl(key, PERSISTENT_TTL_THRESHOLD, PERSISTENT_TTL_BUMP);
}

pub fn has_config(env: &Env) -> bool {
    env.storage().instance().has(&DataKey::Config)
}

pub fn read_config(env: &Env) -> Result<GameConfig, Error> {
    let config = env
        .storage()
        .instance()
        .get(&DataKey::Config)
        .ok_or(Error::NotInitialized)?;
    bump_instance(env);
    Ok(config)
}

pub fn write_config(env: &Env, config: &GameConfig) {
    env.storage().instance().set(&DataKey::Config, config);
    bump_instance(env);
}

pub fn has_enterprise(env: &Env, round_id: u32, owner: &Address) -> bool {
    env.storage()
        .persistent()
        .has(&DataKey::Enterprise(round_id, owner.clone()))
}

pub fn read_enterprise(env: &Env, round_id: u32, owner: &Address) -> Result<Enterprise, Error> {
    let key = DataKey::Enterprise(round_id, owner.clone());
    let ent = env
        .storage()
        .persistent()
        .get(&key)
        .ok_or(Error::EnterpriseNotFound)?;
    bump_persistent_key(env, &key);
    Ok(ent)
}

pub fn write_enterprise(env: &Env, enterprise: &Enterprise) {
    let key = DataKey::Enterprise(enterprise.round_id, enterprise.owner.clone());
    env.storage().persistent().set(&key, enterprise);
    bump_persistent_key(env, &key);
}

pub const ENTERPRISE_PAGE_SIZE: u32 = 64;

pub fn read_enterprise_count(env: &Env, round_id: u32) -> u32 {
    let key = DataKey::EnterpriseCount(round_id);
    if let Some(count) = env.storage().persistent().get(&key) {
        bump_persistent_key(env, &key);
        count
    } else {
        0
    }
}

pub fn read_enterprise_page(env: &Env, round_id: u32, page_idx: u32) -> Vec<Address> {
    let key = DataKey::EnterprisePage(round_id, page_idx);
    if let Some(page) = env.storage().persistent().get(&key) {
        bump_persistent_key(env, &key);
        page
    } else {
        Vec::new(env)
    }
}

/// O(1) append to fixed-size 64-address pages so Sybil account creation can never
/// exceed Soroban's single-entry storage size or CPU budget.
pub fn append_enterprise_list(env: &Env, round_id: u32, owner: &Address) {
    let count = read_enterprise_count(env, round_id);
    let page_idx = count / ENTERPRISE_PAGE_SIZE;
    let page_key = DataKey::EnterprisePage(round_id, page_idx);
    let mut page = read_enterprise_page(env, round_id, page_idx);
    page.push_back(owner.clone());
    env.storage().persistent().set(&page_key, &page);
    bump_persistent_key(env, &page_key);

    let count_key = DataKey::EnterpriseCount(round_id);
    let next_count = count.saturating_add(1);
    env.storage().persistent().set(&count_key, &next_count);
    bump_persistent_key(env, &count_key);
}

pub fn read_intel(
    env: &Env,
    round_id: u32,
    viewer: &Address,
    target: &Address,
) -> Option<ScoutIntel> {
    let key = DataKey::Intel(round_id, viewer.clone(), target.clone());
    let stored: StoredIntel = env.storage().persistent().get(&key)?;
    bump_persistent_key(env, &key);
    let now = env.ledger().timestamp();
    if stored.revealed && now < stored.intel.expires_at_ts {
        Some(stored.intel)
    } else {
        None
    }
}

pub fn write_intel(env: &Env, round_id: u32, viewer: &Address, intel: &ScoutIntel) {
    let key = DataKey::Intel(round_id, viewer.clone(), intel.target.clone());
    let wrapped = StoredIntel {
        revealed: true,
        intel: intel.clone(),
    };
    env.storage().persistent().set(&key, &wrapped);
    bump_persistent_key(env, &key);
}

pub fn touch_intel_footprint(env: &Env, round_id: u32, viewer: &Address, target: &Address) {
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
                expires_at_ts: 0,
                source: IntelSource::Scout,
            },
        },
    };
    env.storage().persistent().set(&key, &wrapped);
    bump_persistent_key(env, &key);
}

pub fn read_attack_cooldown(
    env: &Env,
    round_id: u32,
    attacker: &Address,
    defender: &Address,
) -> Option<u64> {
    let key = DataKey::AttackCooldown(round_id, attacker.clone(), defender.clone());
    if let Some(ts) = env.storage().persistent().get(&key) {
        bump_persistent_key(env, &key);
        Some(ts)
    } else {
        None
    }
}

pub fn write_attack_cooldown(
    env: &Env,
    round_id: u32,
    attacker: &Address,
    defender: &Address,
    ts: u64,
) {
    let key = DataKey::AttackCooldown(round_id, attacker.clone(), defender.clone());
    env.storage().persistent().set(&key, &ts);
    bump_persistent_key(env, &key);
}

pub fn read_pending_revenges(env: &Env, round_id: u32, victim: &Address) -> Vec<PendingRevenge> {
    let key = DataKey::PendingRevenges(round_id, victim.clone());
    if let Some(list) = env.storage().persistent().get(&key) {
        bump_persistent_key(env, &key);
        list
    } else {
        Vec::new(env)
    }
}

pub fn write_pending_revenges(
    env: &Env,
    round_id: u32,
    victim: &Address,
    revenges: &Vec<PendingRevenge>,
) {
    let key = DataKey::PendingRevenges(round_id, victim.clone());
    env.storage().persistent().set(&key, revenges);
    bump_persistent_key(env, &key);
}

pub fn read_tier_leaderboard(env: &Env, round_id: u32, tier: u32) -> Vec<TierLeaderEntry> {
    let key = DataKey::TierLeaderboard(round_id, tier);
    if let Some(list) = env.storage().persistent().get(&key) {
        bump_persistent_key(env, &key);
        list
    } else {
        Vec::new(env)
    }
}

pub fn write_tier_leaderboard(
    env: &Env,
    round_id: u32,
    tier: u32,
    leaders: &Vec<TierLeaderEntry>,
) {
    let key = DataKey::TierLeaderboard(round_id, tier);
    env.storage().persistent().set(&key, leaders);
    bump_persistent_key(env, &key);
}

pub fn read_round_snapshot(env: &Env, round_id: u32) -> Option<RoundJackpotSnapshot> {
    let key = DataKey::RoundSnapshot(round_id);
    let snap = env.storage().persistent().get(&key)?;
    bump_persistent_key(env, &key);
    Some(snap)
}

pub fn write_round_snapshot(env: &Env, snapshot: &RoundJackpotSnapshot) {
    let key = DataKey::RoundSnapshot(snapshot.round_id);
    env.storage().persistent().set(&key, snapshot);
    bump_persistent_key(env, &key);
}

pub fn is_jackpot_claimed(env: &Env, round_id: u32, winner: &Address) -> bool {
    let key = DataKey::JackpotClaimed(round_id, winner.clone());
    if let Some(v) = env.storage().persistent().get::<_, bool>(&key) {
        bump_persistent_key(env, &key);
        v
    } else {
        false
    }
}

pub fn mark_jackpot_claimed(env: &Env, round_id: u32, winner: &Address) {
    let key = DataKey::JackpotClaimed(round_id, winner.clone());
    env.storage().persistent().set(&key, &true);
    bump_persistent_key(env, &key);
}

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

pub fn release_reentrancy_guard(env: &Env) {
    env.storage().temporary().remove(&DataKey::ReentrancyLock);
}
