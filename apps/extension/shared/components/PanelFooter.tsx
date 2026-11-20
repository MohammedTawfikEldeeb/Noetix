import brandMark from '../../../../assets/n_icon_withoutbackground.png';

/** The sidepanel's closing bar, shared by the webpage and YouTube workspaces so both end the same way. */
export function PanelFooter() {
  return (
    <footer className="noetix-footer">
      <div className="noetix-footer-brand">
        <img src={brandMark} alt="" className="noetix-footer-logo" />
        <span className="noetix-footer-name">Noetix</span>
      </div>
      <div className="noetix-footer-rights">
        <span>© 2026 Noetix</span>
        <span className="noetix-footer-dot">•</span>
        <span>All rights reserved</span>
      </div>
    </footer>
  );
}
