import { Suspense } from "react";
import { Brand } from "@/components/Brand";
import { HomeChooser } from "./HomeChooser";

function ProductMockup() {
  return (
    <div className="mock-stage" aria-label="Illustrative preview of a meeting transcript">
      <div className="mock-backdrop" />
      <div className="mock-window">
        <div className="mock-top"><span className="mock-dots"><i /><i /><i /></span><span>MEETING NOTES &nbsp; / &nbsp; LIVE</span><i aria-hidden="true" className="ph ph-dots-three" /></div>
        <div className="mt-6 flex items-start justify-between gap-3">
          <div><p className="eyebrow text-[#8a8c82]">Your workspace</p><h2 className="serif mt-2 text-[30px]">Northwind Sync</h2><p className="preview-small mt-2">Today &nbsp; · &nbsp; 24 min &nbsp; · &nbsp; 2 participants</p></div>
          <span className="rounded-full bg-[#eef4da] px-3 py-1 text-[10px] font-bold text-[#55742e]"><span className="live-dot mr-1" /> Live</span>
        </div>
        <div className="preview-rule" />
        <p className="preview-title">Live transcript <i aria-hidden="true" className="ph ph-dots-three float-right text-[#9b9e93]" /></p>
        <div className="mock-line"><span className="avatar">A</span><div><b>Asha</b> <span className="text-[#aaa]"> &nbsp; 02:14</span><p className="mt-1 text-[#666a60]">Let&apos;s make the next release feel really simple for our customers.</p></div></div>
        <div className="mock-line"><span className="avatar" style={{ background: "#f2e7d8", color: "#866343" }}>B</span><div><b>Ben</b> <span className="text-[#aaa]"> &nbsp; 02:28</span><p className="mt-1 text-[#666a60]">Agreed. I&apos;ll share the updated plan by Friday.</p></div></div>
        <div className="mock-summary"><p className="font-bold"><i aria-hidden="true" className="ph ph-sparkle mr-1" /> Summary preview</p><p className="mt-1 text-[#686d5e]">The team aligned on a simpler release and the next steps for the launch.</p></div>
      </div>
      <div className="participant-stack" aria-hidden="true"><div className="participant-tile"><span className="participant-portrait">A</span><span>Asha</span></div><div className="participant-tile participant-tile-alt"><span className="participant-portrait">B</span><span>Ben</span></div></div>
      <div className="floating-label"><span className="grid h-8 w-8 place-items-center rounded-full bg-[#ecf3d9]"><i aria-hidden="true" className="ph ph-waveform text-base" /></span><span><b>Listening in</b><br /><span className="text-[#85887d]">Every word, in its place</span></span></div>
    </div>
  );
}

function NotesPreview() {
  return (
    <div className="intro-art">
      <div className="document-preview">
        <p className="eyebrow text-[#8a8c82]">Meeting notes &nbsp; / &nbsp; Example</p>
        <h3 className="serif mt-4">Northwind Sync</h3>
        <p className="preview-small mt-2">December 4 &nbsp; · &nbsp; 24 min &nbsp; · &nbsp; Asha, Ben</p>
        <div className="preview-rule" />
        <p className="preview-title"><i aria-hidden="true" className="ph ph-sparkle" /> &nbsp; Summary</p>
        <p className="preview-small">The team aligned on a simpler release experience and agreed on the next steps for the launch.</p>
        <div className="preview-rule" />
        <p className="preview-title">Decisions</p>
        <p className="preview-item"><i aria-hidden="true" className="ph ph-check shrink-0 text-sm text-[#789b37]" /> Focus the release on the core customer journey.</p>
        <div className="preview-rule" />
        <p className="preview-title">Action items</p>
        <p className="preview-item"><i aria-hidden="true" className="ph ph-square text-[#789b37]" /> Share the updated plan <span className="ml-auto whitespace-nowrap text-[#8b8e82]">Ben · Friday</span></p>
        <div className="preview-rule" />
        <p className="preview-title">Transcript</p>
        <p className="preview-small"><b>Asha &nbsp; 02:14</b><br />Let&apos;s make the next release feel really simple for our customers.</p>
      </div>
    </div>
  );
}

const features = [
  { icon: "waveform", title: "Real-time transcription", text: "Watch conversations turn into readable transcripts as people speak." },
  { icon: "users", title: "Intelligent speaker identification", text: "Know who said what, and rename speakers whenever you need to." },
  { icon: "sparkle", title: "AI-powered meeting notes", text: "Turn conversations into summaries, decisions and action items." },
];

export default function Home() {
  return (
    <>
      <header className="site-header">
        <nav className="shell site-nav" aria-label="Main navigation">
          <Brand />
          <div className="nav-links"><a href="#product">Product</a><a href="#features">Features</a><a href="#how-it-works">How it works</a><a href="#use-cases">Use cases</a></div>
          <a className="pill-button" href="#start">Get started <i aria-hidden="true" className="ph ph-arrow-right" /></a>
        </nav>
      </header>
      <main>
        <section className="shell hero" id="product">
          <div>
            <p className="eyebrow mb-6"><span className="live-dot mr-2" /> A little more present, a lot more prepared</p>
            <h1 className="serif">Your meetings deserve a better memory.</h1>
            <p className="hero-copy">Capture every conversation, understand what matters, and turn meetings into clear decisions and actionable notes — automatically.</p>
            <div className="hero-actions"><a className="pill-button" href="#start">Start recording <i aria-hidden="true" className="ph ph-arrow-right" /></a><a className="text-link" href="#how-it-works">Explore how it works <i aria-hidden="true" className="ph ph-arrow-down" /></a></div>
            <p className="hero-note"><i aria-hidden="true" className="ph ph-headphones" /> Made for conversations, not note-taking.</p>
          </div>
          <ProductMockup />
        </section>

        <section className="section bg-[#f1f0e8]" id="features">
          <div className="shell intro-grid">
            <div><p className="eyebrow mb-5 text-[#777a70]">Less typing. More listening.</p><h2 className="serif section-heading">Effortless notes, enhanced instantly.</h2><div className="feature-list">{features.map(({ icon, title, text }) => <div className="feature-row" key={title}><span className="icon-box"><i aria-hidden="true" className={`ph ph-${icon} text-lg`} /></span><div><h3>{title}</h3><p>{text}</p></div></div>)}</div></div>
            <NotesPreview />
          </div>
        </section>

        <section className="section shell" id="how-it-works">
          <div className="story-grid"><div className="story-copy"><p className="eyebrow text-[#777a70]">From conversation to clarity</p><h2 className="serif section-heading mt-5">The details, without the distraction.</h2><p>Be there for the conversation. Venxa keeps track of what was said, so you can come back to what matters.</p><a className="text-link mt-7" href="#start">See it in action <i aria-hidden="true" className="ph ph-arrow-right" /></a></div><NotesPreview /></div>
          <div className="steps">
            <div className="step"><span className="eyebrow text-[#92968b]">01 / Capture</span><h3 className="serif">Start listening.</h3><p>Record your microphone, a shared browser tab, or both. Try a sample meeting to see the flow.</p></div>
            <div className="step"><span className="eyebrow text-[#92968b]">02 / In the moment</span><h3 className="serif">Stay present.</h3><p>Follow the live transcript, rename speakers and highlight the moments worth returning to.</p></div>
            <div className="step"><span className="eyebrow text-[#92968b]">03 / After the meeting</span><h3 className="serif">Leave with clarity.</h3><p>Find summaries, decisions and action items alongside links back to the original conversation.</p></div>
          </div>
        </section>

        <section className="section dark-section"><div className="shell"><p className="eyebrow text-[#b8c2a2]">A better kind of busy</p><h2 className="serif section-heading mt-5 max-w-xl">Helping busy people through busy days.</h2><p className="mt-5 text-sm text-[#b7bbad]">Illustrative examples, not customer endorsements.</p><div className="quotes"><div className="quote"><p>“A little more focus in the meeting, and a lot less catching up afterwards.”</p><small>Illustrative team lead</small></div><div className="quote"><p>“The most useful notes are the ones that bring you right back to the conversation.”</p><small>Illustrative project manager</small></div><div className="quote"><p>“It&apos;s easier to move forward when everyone knows what was decided.”</p><small>Illustrative designer</small></div></div></div></section>

        <section className="section shell" id="use-cases">
          <div className="compat-heading">
            <h2 className="serif">At home in your meeting.</h2>
            <p>Meet, Zoom, Teams or another browser meeting. Capture the conversation from a shared tab in Chrome or Edge.</p>
          </div>
          <div className="compat-list" role="list" aria-label="Meeting usage contexts">
            <div className="compat-app" role="listitem"><span className="compat-tile text-[#408653]"><i aria-hidden="true" className="ph ph-google-logo" /></span><span>Google Meet</span></div>
            <div className="compat-app" role="listitem"><span className="compat-tile text-[#2874e8]"><i aria-hidden="true" className="ph ph-video-camera" /></span><span>Zoom in browser</span></div>
            <div className="compat-app" role="listitem"><span className="compat-tile text-[#6960bd]"><i aria-hidden="true" className="ph ph-microsoft-teams-logo" /></span><span>Teams in browser</span></div>
            <div className="compat-app" role="listitem"><span className="compat-tile text-[#697859]"><i aria-hidden="true" className="ph ph-browser" /></span><span>Browser meetings</span></div>
          </div>
          <p className="mt-4 text-xs text-[#777a70]">Share the meeting tab and enable tab audio when prompted. These are usage contexts, not official integrations.</p>
        </section>

        <section className="section bg-[#f1f0e8]" id="start"><div className="shell story-grid"><div className="story-copy"><p className="eyebrow text-[#777a70]">Ready when you are</p><h2 className="serif section-heading mt-5">Make space for the conversation.</h2><p>Choose what you&apos;d like to capture, or take Venxa for a spin with a sample meeting.</p><p className="mt-5 text-sm text-[#777a70]"><i aria-hidden="true" className="ph ph-microphone mr-2" /> Chrome and Edge on desktop</p></div><Suspense><HomeChooser /></Suspense></div></section>
        <section className="final-cta"><div className="shell flex flex-wrap items-end justify-between gap-8"><div><p className="eyebrow mb-5">Meetings, remembered</p><h2 className="serif section-heading">Perfect meeting memory.</h2><p className="mt-5">Stop worrying about what you missed. Focus on the conversation.</p></div><a className="pill-button dark" href="#start">Start recording <i aria-hidden="true" className="ph ph-arrow-right" /></a></div></section>
      </main>
      <footer className="shell footer">
        <div className="footer-grid">
          <div className="footer-intro"><Brand /><p>Make every conversation count.</p></div>
          <nav aria-label="Footer navigation" className="footer-navigation">
            <div><h2>Product</h2><a href="#product">Overview</a><a href="#how-it-works">How it works</a><a href="#start">Start recording</a></div>
            <div><h2>Explore</h2><a href="#features">Features</a><a href="#use-cases">Use cases</a></div>
            <div><h2>Resources</h2><a href="https://github.com/priyacha123/wingsa_ai_notetracker">Documentation</a></div>
          </nav>
        </div>
        <div className="footer-meta"><span>Built for better conversations.</span><span>© {new Date().getFullYear()} Venxa AI NoteTracker</span></div>
        <div className="footer-wordmark" aria-hidden="true"><span><i className="ph ph-waveform" /></span>venxa</div>
      </footer>
    </>
  );
}
