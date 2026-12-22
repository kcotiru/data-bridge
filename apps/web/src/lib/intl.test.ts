import { describe, expect, it } from "vitest";
import { browserFormat, formatter } from "./intl";

describe("formatter", () => {
  it("formats in en-US and UTC until the page has hydrated, then in the browser's locale and zone", () => {
    const time = formatter((locale, timeZone) => new Intl.DateTimeFormat(locale, { timeStyle: "short", timeZone }));
    expect(time().resolvedOptions()).toMatchObject({ locale: "en-US", timeZone: "UTC" });

    browserFormat(false);
    expect(time().resolvedOptions().timeZone).toBe("UTC");

    browserFormat(true);
    const own = new Intl.DateTimeFormat().resolvedOptions();
    expect(time().resolvedOptions()).toMatchObject({ locale: own.locale, timeZone: own.timeZone });
  });
});
