/** Quick notes live at the top of the app; any screen can ask for them. */
export const QUICK_NOTES_EVENT = "mentorion-quick-notes";
export const openQuickNotes = () => window.dispatchEvent(new Event(QUICK_NOTES_EVENT));
