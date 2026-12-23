import { Link } from "react-router-dom";
import { PRIVACY, TERMS, type LegalDocument } from "./legalText";

function Legal({ title, updated, sections }: LegalDocument) {
  return (
    <main className="legal-screen">
      <h1>{title}</h1>
      <p className="legal-screen__date">Last updated {updated}</p>
      {sections.map(({ heading, body }) => (
        <section key={heading}>
          <h2>{heading}</h2>
          {body.map((paragraph) => <p key={paragraph}>{paragraph}</p>)}
        </section>
      ))}
      <nav>
        <Link to="/privacy">Privacy Policy</Link> · <Link to="/terms">Terms</Link> ·{" "}
        <Link to="/delete-account">Delete account</Link> · <Link to="/">Wake Up Ram</Link>
      </nav>
    </main>
  );
}

export const PrivacyScreen = () => <Legal {...PRIVACY} />;
export const TermsScreen = () => <Legal {...TERMS} />;
