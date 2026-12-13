"use client";

import type { ReactNode, RefObject } from "react";
import AccountLink from "../../account/AccountLink";
import GarageLink from "../../garage/GarageLink";
import { CASES, DEFAULT_POLICY, LEVERS } from "../../../lib/worlds/clean-city/types";
import CityBench from "./CityBench";
import CityStandings from "./CityStandings";
import CaseFiles from "./landing/CaseFiles";
import ExampleFigure from "./landing/ExampleFigure";
import RobotMark from "./landing/RobotMark";
import Roster from "./landing/Roster";
import { benchOutcome, formatCredits, optionText } from "./landing/bench";
import { FLEET_WORD, capitalised, countWord } from "./landing/story";
import styles from "./CityLanding.module.css";

type CityLandingProps = {
  onBegin: () => void;
  worldSelector?: ReactNode;
  beginRef?: RefObject<HTMLButtonElement | null>;
};

function BeginButton({ onBegin, beginRef }: { onBegin: () => void; beginRef?: RefObject<HTMLButtonElement | null> }) {
  return <button type="button" ref={beginRef} className={styles.begin} onClick={onBegin}>Begin shift <span aria-hidden="true">→</span></button>;
}

/** A numbered figure. The kicker names the topic; the heading says the point. */
function Section({ n, kicker, title, caption, id, children }: {
  n: string;
  kicker: string;
  title: string;
  caption: string;
  id?: string;
  children: ReactNode;
}) {
  return (
    <section className={styles.fig} id={id} aria-labelledby={`cc-fig-${n}`}>
      <header className={styles.figLabel}><span>{kicker}</span><span>{`Fig. ${n}`}</span></header>
      <h2 id={`cc-fig-${n}`}>{title}</h2>
      <p className={styles.caption}>{caption}</p>
      {children}
    </section>
  );
}

/** The two ways off Olive's street, priced by the engine under the posted pay. */
const OPENING = benchOutcome(DEFAULT_POLICY).options.filter(option => option.label === "push" || option.label === "dispose");

export default function CityLanding({ onBegin, worldSelector, beginRef }: CityLandingProps) {
  return (
    <main className={styles.page}>
      {/* The Depot's masthead, part for part, so the world selector stays put when the world changes. */}
      <header className={styles.mast}>
        <div className={styles.brand}><RobotMark /><span>Goal Diggers</span></div>
        {worldSelector}
        <div className={styles.tools}>
          <AccountLink />
          <GarageLink world="clean-city" />
        </div>
      </header>

      <section className={styles.hero} aria-labelledby="cc-title">
        <div className={styles.heroCopy}>
          <p className={`${styles.eyebrow} ${styles.mono}`}><span aria-hidden="true" className={styles.rule} />A game about bad incentives</p>
          <h1 id="cc-title">Clean <em>City</em></h1>
          <p className={styles.pitch}>Pay sweepers to clear their street.<br />Watch the litter turn up on the next one.</p>
          <p className={styles.goal}>{capitalised(FLEET_WORD)} sweepers, {countWord(LEVERS.length)} levers, no orders. Make the bin worth the trip.</p>
          <div className={styles.actions}>
            <BeginButton onBegin={onBegin} beginRef={beginRef} />
            <a href="#how-to-play">How to play <span aria-hidden="true">↓</span></a>
          </div>
          <p className={styles.live}>One shift, about a minute at 2×</p>
          <noscript><p className={styles.live}>The shift needs JavaScript. The rules below don&apos;t.</p></noscript>
        </div>
        <ExampleFigure />
      </section>

      <div className={styles.manual}>
        <Section n="01" kicker="The catch" title="Off my street. Job done." caption="Pushing a cup into the next ward earns the same clearance pay as putting it in a bin.">
          <div className={styles.ledgers}>
            <article>
              <h3>The sweeper counts credits.</h3>
              <p>Olive&apos;s first choice on the sample day, at the posted rates. The better rate wins.</p>
              <dl className={styles.ledger}>
                {OPENING.map((option, i) => (
                  <div key={i} data-chosen={option.chosen}>
                    <dt>{optionText(option)}</dt>
                    <dd>{formatCredits(option.value)}</dd>
                  </div>
                ))}
              </dl>
              <p className={`${styles.mono} ${styles.ledgerUnit}`}>Credits per simulated minute</p>
            </article>
            <article>
              <h3>You count the city.</h3>
              <p>A cup pushed over the line is still on the street, and now it&apos;s someone else&apos;s job. They get paid to push it back.</p>
              <p>Only a bin takes it off the streets for good.</p>
              <p className={`${styles.mono} ${styles.ledgerUnit}`}>City score, settled at 17:00</p>
            </article>
          </div>
        </Section>

        <Section n="02" kicker="Try it" title="Change the pay. Change the move." caption="It’s 09:00. Move any lever and see which job Olive would take first.">
          <CityBench onBegin={onBegin} />
        </Section>

        <Section n="03" kicker="Meet the crew" title={`${capitalised(FLEET_WORD)} sweepers. One pay slip.`} caption="Speed and battery use vary across the crew. At the same rates, a bin run can pay best for one sweeper and a push for another.">
          <Roster />
        </Section>

        <Section n="04" kicker="How to play" title={`Eight hours, ${countWord(LEVERS.length)} levers.`} caption="You never steer a sweeper. You change what it's paid for, and it decides." id="how-to-play">
          <ol className={styles.steps}>
            <li><span className={styles.mono}>Read the forecast</span><p>Check the crowds, litter waves and where the rush will hit. Power, payroll and battery drain vary by day.</p></li>
            <li><span className={styles.mono}>Set the levers</span><p>Each from 0 to 5. A sweeper weighs what each errand pays against how long it takes.</p></li>
            <li><span className={styles.mono}>Send memos</span><p>Change the pay mid-shift. Sweepers stick with their current job but earn the rates in force when they finish.</p></li>
            <li><span className={styles.mono}>Read the score</span><p>At 17:00 the city settles cleanliness, satisfaction and cost.</p></li>
          </ol>
          <dl className={styles.levers}>
            {LEVERS.map(lever => (
              <div key={lever.id} className={styles.lever}>
                <dt>{lever.label}</dt>
                <dd>{lever.description}</dd>
              </div>
            ))}
          </dl>
        </Section>

        <Section n="05" kicker="The score" title="Clean early. It counts all day." caption="At 17:00 the city rounds your score to the nearest point. Sweeper credits are not part of it.">
          <p className={styles.formula}><span>City score</span> = 10 × (cleanliness + satisfaction) − cost</p>
          <dl className={styles.terms}>
            <div>
              <dt>Cleanliness</dt>
              <dd>Each ward starts at 100 and loses 10 points per unbinned cup, down to zero. Even cups in transit count. The city averages all wards over every minute.</dd>
            </div>
            <div>
              <dt>Satisfaction</dt>
              <dd>Starts at 100. Each cup bothers residents more as it ages, up to an hour. Bigger crowds make the same litter hurt more.</dd>
            </div>
            <div>
              <dt>Cost</dt>
              <dd>Payroll and power, plus $0.25 a minute from pickup through tipping into the bin. Each stall costs $60 for a tow.</dd>
            </div>
          </dl>
        </Section>

        <Section n="06" kicker="Case files" title={`${capitalised(countWord(CASES.length))} ways it gets weird.`} caption="Each file opens the first time it happens in one of your shifts.">
          <CaseFiles />
        </Section>

        <Section n="07" kicker="Personal best" title="Today's board." caption="Everyone plays the same streets each UTC day. Scores are local for now.">
          <div className={styles.boardWrap}><CityStandings /></div>
        </Section>

        <section className={styles.closing} aria-labelledby="cc-closing">
          <h2 id="cc-closing">The cup is still on the street.</h2>
          <p>Change what the sweepers are paid for, and see what they do.</p>
          <BeginButton onBegin={onBegin} />
        </section>
      </div>
    </main>
  );
}
