import { useState } from 'react';
import { FileText, LogIn, MessageCircle, StickyNote } from 'lucide-react';
import { openSignIn } from '../services/web-app';
import { errorMessage } from '../../../shared/utils/guards';
import brandWordmark from '../../../../../assets/fullword_notix_withoutbackground.png';

const FEATURES = [
  { icon: FileText, text: 'Summarize YouTube videos, web pages and PDFs.' },
  { icon: MessageCircle, text: 'Ask questions and get answers from the source.' },
  { icon: StickyNote, text: 'Keep notes and highlights, then export them.' },
];

/**
 * What the side panel shows until the user is signed in. Sign-in happens on the website, which
 * hands the session back to the extension (see `useAuthSession`).
 */
export function SignInScreen() {
  const [error, setError] = useState('');

  function signIn() {
    setError('');
    void openSignIn().catch((cause: unknown) => setError(errorMessage(cause, 'Could not open the sign-in page. Try again.')));
  }

  return (
    <main className="signin-screen">
      <img className="signin-wordmark" src={brandWordmark} alt="Noetix" />
      <h1>Understand more.<br />Remember better.</h1>
      <ul className="signin-features">
        {FEATURES.map(({ icon: Icon, text }) => (
          <li key={text}><Icon size={16} aria-hidden="true" /><span>{text}</span></li>
        ))}
      </ul>
      <button type="button" className="signin-cta" onClick={signIn}>
        <LogIn size={15} aria-hidden="true" />
        <span>Sign in with Google</span>
      </button>
      <p className="signin-note">New accounts get 7 days of Pro, free. No card needed.</p>
      {error && <p className="signin-error" role="alert">{error}</p>}
    </main>
  );
}
