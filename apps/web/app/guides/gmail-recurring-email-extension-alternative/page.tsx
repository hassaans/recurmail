import { GuidePage } from "../../../components/GuidePage";
import {
  buildGuideMetadata,
  EXTENSION_ALTERNATIVE_GUIDE,
} from "../../../lib/guides";

export const metadata = buildGuideMetadata(EXTENSION_ALTERNATIVE_GUIDE);

export default function GmailExtensionAlternativeGuide() {
  return <GuidePage guide={EXTENSION_ALTERNATIVE_GUIDE} />;
}
