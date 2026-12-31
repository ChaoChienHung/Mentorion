import type { MentorionLang } from "../i18n";
import { ConfirmDialog } from "./FeedbackOverlay";

/** Asked before closing a quiz with answers that was not finished. Each answer is stored when given, so only the result is lost. */
export function LeaveQuizDialog({
  open,
  answered,
  lang,
  onLeave,
  onStay,
}: {
  open: boolean;
  answered: number;
  lang: MentorionLang;
  onLeave: () => void;
  onStay: () => void;
}) {
  const zh = lang === "zh-Hant";
  return (
    <ConfirmDialog
      open={open}
      title={zh ? "結束這次測驗？" : "End this quiz?"}
      message={
        zh
          ? `已作答的 ${answered} 題都有記錄，但還沒交卷，不會有這次的成績。`
          : `Your ${answered} answer(s) are recorded, but without finishing there is no result for this quiz.`
      }
      confirmLabel={zh ? "結束測驗" : "End quiz"}
      cancelLabel={zh ? "繼續作答" : "Keep going"}
      onConfirm={onLeave}
      onCancel={onStay}
    />
  );
}
