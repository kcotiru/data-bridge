import { LoaderCircle } from "lucide-react";

/** The one busy indicator: decorative, since the button or alert text already says what is happening. */
export function Spinner() {
  return <LoaderCircle className="animate-spin" aria-hidden="true" />;
}
