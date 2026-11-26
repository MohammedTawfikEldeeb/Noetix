import { ArrowRight } from 'lucide-react';
import brandMark from '../../../../../assets/n_icon_withoutbackground.png';
import { askAnythingLabel, isRtlLabel } from '../utils/ask-anything';

/** The one invitation under a summary, as a message from Noetix: it opens the chat. */
export function AskAnything({ language, sample, onOpen }: {
  /** The output-language preference, or "auto". */
  language: string;
  /** Text on screen, used to tell the language when the preference is "auto". */
  sample: string;
  onOpen: () => void;
}) {
  const label = askAnythingLabel(language, sample);
  return (
    <button type="button" className="ask-anything" dir={isRtlLabel(label) ? 'rtl' : 'ltr'} onClick={onOpen}>
      <span className="ask-anything-icon" aria-hidden="true"><img src={brandMark} alt="" /></span>
      <span className="ask-anything-bubble">
        {label}
        <span className="ask-anything-go" aria-hidden="true"><ArrowRight size={13} /></span>
      </span>
    </button>
  );
}
