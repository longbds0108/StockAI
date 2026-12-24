import { AgentStory } from "./AgentStory";
import { SectionHeader } from "./SectionHeader";
import { Reveal } from "./motion";

export function AgentSection() {
  return (
    <section className="section relative bg-gradient-to-b from-white via-surface to-white" id="agent">
      <div className="container-page">
        <Reveal>
          <SectionHeader
            title="AI Procurement Agent"
            subtitle="From a low shelf to a supplier-ready order in four clear steps. You approve every purchase."
          />
        </Reveal>
        <AgentStory />
      </div>
    </section>
  );
}
