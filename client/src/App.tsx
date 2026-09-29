const flags = [
  { key: "new_checkout", enabled: true, rollout: 25, rule: "plan = pro" },
  { key: "ai_assist", enabled: false, rollout: 0, rule: "off" }
];

export default function App() {
  return (
    <main>
      <header>
        <h1>Feature Flags</h1>
        <p>Rollouts, targeting rules, SDK evaluation, and audit history.</p>
      </header>
      <section>
        {flags.map((flag) => (
          <article key={flag.key}>
            <div>
              <strong>{flag.key}</strong>
              <span>{flag.rule}</span>
            </div>
            <div className="rollout"><span style={{ width: `${flag.rollout}%` }} /></div>
            <em>{flag.enabled ? `${flag.rollout}%` : "Off"}</em>
          </article>
        ))}
      </section>
    </main>
  );
}
