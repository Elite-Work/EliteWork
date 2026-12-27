import React from "react";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { axe, toHaveNoViolations } from "jest-axe";
import CooperativePage from "@/app/cooperative/page";
import { DriverManifestForm } from "@/components/ui/DriverManifestForm";
import { FormField } from "@/components/ui/FormField";
import { api } from "@/lib/api";

expect.extend(toHaveNoViolations);

jest.mock("next/link", () => {
  const MockLink = ({
    children,
    href,
    ...rest
  }: {
    children: React.ReactNode;
    href: string;
  }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  );
  MockLink.displayName = "MockLink";
  return MockLink;
});

jest.mock("@/lib/api", () => ({
  api: {
    cooperatives: {
      pilotRegister: jest.fn(),
    },
  },
}));

const mockPilotRegister = api.cooperatives
  .pilotRegister as jest.MockedFunction<
  NonNullable<typeof api.cooperatives>["pilotRegister"]
>;

describe("Accessibility audit — key frontend forms (WCAG 2.1 AA)", () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  describe("Cooperative Pilot Registration form (/cooperative)", () => {
    it("default form has accessible labels and no axe violations", async () => {
      const { container } = render(<CooperativePage />);

      expect(
        screen.getByRole("heading", {
          level: 1,
          name: "Cooperative Pilot Program",
        }),
      ).toBeInTheDocument();
      expect(screen.getByLabelText(/Cooperative Name/i)).toBeInTheDocument();
      expect(
        screen.getByLabelText(/Admin Stellar Wallet Address/i),
      ).toBeInTheDocument();
      expect(screen.getByLabelText(/Contact Email/i)).toBeInTheDocument();
      expect(screen.getByLabelText(/Region \/ State/i)).toBeInTheDocument();
      expect(screen.getByLabelText(/Estimated Members/i)).toBeInTheDocument();
      expect(
        screen.getByLabelText(/Description \/ Commodity Focus/i),
      ).toBeInTheDocument();
      expect(
        screen.getByRole("button", { name: /Register Cooperative for Pilot/i }),
      ).toBeEnabled();

      expect(await axe(container)).toHaveNoViolations();
    });

    it("surfaces registration errors in an accessible alert region with no axe violations", async () => {
      const user = userEvent.setup();
      mockPilotRegister.mockRejectedValueOnce(
        new Error("Wallet address already registered"),
      );

      const { container } = render(<CooperativePage />);
      await user.type(
        screen.getByLabelText(/Cooperative Name/i),
        "Northern Valley Farmers Alliance",
      );
      await user.type(
        screen.getByLabelText(/Admin Stellar Wallet Address/i),
        "G" + "A".repeat(55),
      );
      await user.type(
        screen.getByLabelText(/Contact Email/i),
        "admin@cooperative.org",
      );
      await user.type(screen.getByLabelText(/Region \/ State/i), "Kano, Nigeria");
      await user.click(
        screen.getByRole("button", { name: /Register Cooperative for Pilot/i }),
      );

      const alert = await screen.findByRole("alert");
      expect(alert).toHaveTextContent("Wallet address already registered");
      expect(await axe(container)).toHaveNoViolations();
    });

    it("confirmation state after registration has no axe violations", async () => {
      const user = userEvent.setup();
      mockPilotRegister.mockResolvedValueOnce({
        id: "coop-001",
        name: "Northern Valley Farmers Alliance",
        adminWallet: "G" + "A".repeat(55),
        contactEmail: "admin@cooperative.org",
        region: "Kano, Nigeria",
        trialPeriod: true,
        isTrialPeriod: true,
        trialDays: 90,
        trialEndsAt: "2027-03-19T00:00:00.000Z",
        status: "ACTIVE",
        createdAt: "2026-12-19T00:00:00.000Z",
      });

      const { container } = render(<CooperativePage />);
      await user.type(
        screen.getByLabelText(/Cooperative Name/i),
        "Northern Valley Farmers Alliance",
      );
      await user.type(
        screen.getByLabelText(/Admin Stellar Wallet Address/i),
        "G" + "A".repeat(55),
      );
      await user.type(
        screen.getByLabelText(/Contact Email/i),
        "admin@cooperative.org",
      );
      await user.type(screen.getByLabelText(/Region \/ State/i), "Kano, Nigeria");
      await user.click(
        screen.getByRole("button", { name: /Register Cooperative for Pilot/i }),
      );

      expect(
        await screen.findByTestId("confirmation-state"),
      ).toBeInTheDocument();
      expect(await axe(container)).toHaveNoViolations();
    });
  });

  describe("DriverManifestForm (Ship-First delivery manifest modal)", () => {
    it("open dialog has accessible name, labeled fields, and no axe violations", async () => {
      render(
        <DriverManifestForm
          isOpen={true}
          onComplete={jest.fn()}
          onDismiss={jest.fn()}
        />,
      );

      const dialog = await screen.findByRole("dialog");
      expect(dialog).toHaveAccessibleName("Driver Manifest");
      expect(dialog).toHaveAccessibleDescription(
        /Enter driver and vehicle data for the Ship-First transit phase/i,
      );
      expect(screen.getByLabelText(/Driver Name/i)).toBeInTheDocument();
      expect(screen.getByLabelText(/Driver Phone/i)).toBeInTheDocument();
      expect(screen.getByLabelText(/License Plate/i)).toBeInTheDocument();
      expect(
        screen.getByRole("button", { name: "Submit Manifest" }),
      ).toBeDisabled();

      expect(await axe(dialog)).toHaveNoViolations();
    });

    it("enables submission once required fields are filled and remains free of axe violations", async () => {
      const user = userEvent.setup();
      render(
        <DriverManifestForm
          isOpen={true}
          onComplete={jest.fn()}
          onDismiss={jest.fn()}
        />,
      );

      const dialog = await screen.findByRole("dialog");
      await user.type(screen.getByLabelText(/Driver Name/i), "Amina Khalid");
      await user.type(
        screen.getByLabelText(/Driver Phone/i),
        "+234 803 000 0000",
      );
      await user.type(screen.getByLabelText(/License Plate/i), "GEG 1123 H");

      expect(
        screen.getByRole("button", { name: "Submit Manifest" }),
      ).toBeEnabled();
      expect(await axe(dialog)).toHaveNoViolations();
    });
  });

  describe("FormField accessible wiring", () => {
    it("links label, hint, and error descriptions without axe violations", async () => {
      const { container } = render(
        <FormField
          label="Seller Stellar Address"
          name="seller-address"
          required
          error="Must be a valid Ed25519 public key"
        >
          <input type="text" />
        </FormField>,
      );

      const input = screen.getByLabelText(/Seller Stellar Address/i);
      expect(input).toHaveAttribute("aria-invalid", "true");
      expect(input).toHaveAttribute(
        "aria-describedby",
        expect.stringContaining("-error"),
      );
      expect(await axe(container)).toHaveNoViolations();
    });
  });
});
