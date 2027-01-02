import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { ProviderChoices } from "@/visits/ProviderChoices";
import { CallForm } from "@/intro/Calls";
import { callsAPI } from "@/intro/api";
import { services } from "@/visits/api";

const provider = {
  id: "one",
  displayName: "Dr A",
  qualification: "BPT",
  specialization: "Rehabilitation",
  yearsOfExperience: 5,
  bio: "Sports recovery",
  availableTimes: ["11:00", "14:00"],
};
it("shows the profile and makes a choice explicit even if there is only one match", () => {
  const html = renderToStaticMarkup(
    <ProviderChoices
      results={{ providers: [provider] }}
      time="11:00"
      onSelect={vi.fn()}
    />,
  );
  expect(html).toContain("Dr A");
  expect(html).toContain("BPT · Rehabilitation · 5 years of experience");
  expect(html).toContain("View profile");
  expect(html).toContain("Sports recovery");
  expect(html).toContain("Choose Dr A at 11:00 AM");
  expect(html).not.toContain("Request visit");
});
it("never offers an occupied time when the provider is free later that day", () => {
  const html = renderToStaticMarkup(
    <ProviderChoices
      results={{ providers: [], alternatives: [provider] }}
      time="10:00"
      onSelect={vi.fn()}
    />,
  );
  expect(html).toContain("No physiotherapists available at 10:00 AM");
  expect(html).not.toContain("Choose Dr A at 10:00 AM");
  expect(html).toContain("Choose Dr A at 2:00 PM");
});
it("starts a callback with a search, not a preselected provider or request", () => {
  const html = renderToStaticMarkup(
    <CallForm
      gateway={callsAPI}
      catalog={services}
      demo={false}
      onBooked={vi.fn()}
    />,
  );
  expect(html).toContain("Find physiotherapists");
  expect(html).not.toContain("Request free call");
  expect(html).not.toContain("Mobile number");
});
