import { formatUsdc } from "../engine/constants";
import type { FogOfWarView } from "../engine/gameEngine";

export const HomeJackpot: React.FC<{ view: FogOfWarView }> = ({ view }) => (
  <section className="home-jackpot" aria-label="City jackpots" data-testid="home-jackpot">
    <div className="home-jackpot-main">
      <span className="home-kicker">Bounty Pool</span>
      <strong className="home-jackpot-value" data-testid="home-bounty-pool">{formatUsdc(view.bountyPool)}</strong>
      <span className="home-currency">Test USDC</span>
    </div>
    <div className="home-jackpot-stash">
      <span className="home-kicker">Bot Thief Stash</span>
      <strong className="home-stash-value" data-testid="home-thief-stash">{formatUsdc(view.botThiefStash)}</strong>
      <span className="home-currency">Test USDC · Hidden among rivals</span>
    </div>
  </section>
);

export const HomeSummary: React.FC<{ view: FogOfWarView }> = ({ view }) => (
  <div className="home-summary span-12">
    <HomeJackpot view={view} />
  </div>
);
