import "@fontsource/space-grotesk/latin-500.css";
import "@fontsource/space-grotesk/latin-700.css";
import { cancelRender, continueRender, delayRender } from "remotion";

export const fontFamily = '"Space Grotesk"';

// The first frame is the cover. Wait for both bundled weights so it cannot
// be captured with a fallback face while the local font files are loading.
if (typeof document !== "undefined") {
  const handle = delayRender("Loading local Space Grotesk");
  Promise.all(
    [500, 700].map(async (weight) => {
      const faces = await document.fonts.load(`${weight} 16px ${fontFamily}`);
      if (!faces.length) throw new Error(`Missing Space Grotesk ${weight}`);
    }),
  )
    .then(() => continueRender(handle))
    .catch(cancelRender);
}
