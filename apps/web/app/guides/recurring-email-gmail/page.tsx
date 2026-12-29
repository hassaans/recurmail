import { GuidePage } from "../../../components/GuidePage";
import {
  buildGuideMetadata,
  RECURRING_EMAIL_GMAIL_GUIDE,
} from "../../../lib/guides";

export const metadata = buildGuideMetadata(RECURRING_EMAIL_GMAIL_GUIDE);

export default function RecurringEmailGmailGuide() {
  return <GuidePage guide={RECURRING_EMAIL_GMAIL_GUIDE} />;
}
