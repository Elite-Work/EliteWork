import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { Keypair } from "@stellar/stellar-sdk";
import CooperativePage from "../page";
import { api } from "@/lib/api";

const MEMBER_WALLET = Keypair.random().publicKey();
const ADMIN_WALLET = Keypair.random().publicKey();
let mockAuthenticated = false;

jest.mock("@/lib/api", () => ({
  api: {
    cooperatives: {
      pilotRegister: jest.fn(),
      listManaged: jest.fn(),
      listMyInvitations: jest.fn(),
      getManagement: jest.fn(),
      inviteMember: jest.fn(),
      acceptInvitation: jest.fn(),
      updateMemberRole: jest.fn(),
    },
  },
}));

jest.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ token: "admin-token", isAuthenticated: mockAuthenticated }),
}));

describe("CooperativePage pilot registration flow (#495)", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockAuthenticated = false;
    (api.cooperatives.listManaged as jest.Mock).mockResolvedValue({ items: [] });
    (api.cooperatives.listMyInvitations as jest.Mock).mockResolvedValue({ items: [] });
  });

  it("renders the pilot registration form with all required fields", () => {
    render(<CooperativePage />);

    expect(screen.getByRole("heading", { name: /cooperative pilot program/i })).toBeInTheDocument();
    expect(screen.getByLabelText(/cooperative name/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/admin stellar wallet/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/contact email/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/region/i)).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /register cooperative for pilot/i }),
    ).toBeInTheDocument();
  });

  it("submits the form and displays the confirmation state", async () => {
    (api.cooperatives.pilotRegister as jest.Mock).mockResolvedValueOnce({
      id: "coop-pilot-test123",
      name: "Northern Farmers Alliance",
      adminWallet: "GA7QYNF7SOWQ3GLR2BGMZEHXAVIRZA4KVWLTJJFC7MGXUA74P7UJVWGS",
      contactEmail: "admin@northernfarmers.org",
      region: "Kaduna",
      trialPeriod: true,
      isTrialPeriod: true,
      trialDays: 90,
      trialEndsAt: new Date(Date.now() + 90 * 86400 * 1000).toISOString(),
      status: "ACTIVE",
    });

    render(<CooperativePage />);

    fireEvent.change(screen.getByLabelText(/cooperative name/i), {
      target: { value: "Northern Farmers Alliance" },
    });
    fireEvent.change(screen.getByLabelText(/admin stellar wallet/i), {
      target: { value: "GA7QYNF7SOWQ3GLR2BGMZEHXAVIRZA4KVWLTJJFC7MGXUA74P7UJVWGS" },
    });
    fireEvent.change(screen.getByLabelText(/contact email/i), {
      target: { value: "admin@northernfarmers.org" },
    });
    fireEvent.change(screen.getByLabelText(/region/i), {
      target: { value: "Kaduna" },
    });

    fireEvent.click(
      screen.getByRole("button", { name: /register cooperative for pilot/i }),
    );

    await waitFor(() => {
      expect(screen.getByTestId("confirmation-state")).toBeInTheDocument();
    });

    expect(screen.getByText(/pilot registration confirmed!/i)).toBeInTheDocument();
    expect(screen.getByText("Northern Farmers Alliance")).toBeInTheDocument();
    expect(screen.getByText("coop-pilot-test123")).toBeInTheDocument();
    expect(screen.getByText(/90 days active/i)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /go to bulk import/i })).toBeInTheDocument();
  });

  it("displays error state when pilot registration fails", async () => {
    (api.cooperatives.pilotRegister as jest.Mock).mockRejectedValueOnce(
      new Error("Wallet address is already registered in another pilot cohort"),
    );

    render(<CooperativePage />);

    fireEvent.change(screen.getByLabelText(/cooperative name/i), {
      target: { value: "Duplicate Coop" },
    });
    fireEvent.change(screen.getByLabelText(/admin stellar wallet/i), {
      target: { value: "GA7QYNF7SOWQ3GLR2BGMZEHXAVIRZA4KVWLTJJFC7MGXUA74P7UJVWGS" },
    });
    fireEvent.change(screen.getByLabelText(/contact email/i), {
      target: { value: "dup@coop.org" },
    });
    fireEvent.change(screen.getByLabelText(/region/i), {
      target: { value: "Kano" },
    });

    fireEvent.click(
      screen.getByRole("button", { name: /register cooperative for pilot/i }),
    );

    await waitFor(() => {
      expect(screen.getByRole("alert")).toBeInTheDocument();
    });

    expect(
      screen.getByText(/wallet address is already registered in another pilot cohort/i),
    ).toBeInTheDocument();
  });

  it("lists pending invitations and sends a wallet invitation with the selected role", async () => {
    const management = {
      id: "coop-pilot-a",
      name: "Northern Farmers",
      members: [{
        id: 1,
        cooperativeId: "coop-pilot-a",
        walletAddress: ADMIN_WALLET,
        role: "ADMIN",
      }],
      invitations: [{
        id: 2,
        cooperativeId: "coop-pilot-a",
        walletAddress: MEMBER_WALLET,
        role: "MEMBER",
        status: "PENDING",
        invitedBy: ADMIN_WALLET,
      }],
    };
    (api.cooperatives.listManaged as jest.Mock).mockResolvedValue({
      items: [{ id: "coop-pilot-a", name: "Northern Farmers", region: "Kaduna" }],
    });
    mockAuthenticated = true;
    (api.cooperatives.getManagement as jest.Mock).mockResolvedValue(management);
    (api.cooperatives.inviteMember as jest.Mock).mockResolvedValue(management.invitations[0]);
    (api.cooperatives.updateMemberRole as jest.Mock).mockResolvedValue({
      ...management.members[0],
      role: "MEMBER",
    });

    render(<CooperativePage />);

    expect(await screen.findByText(/pending invitations \(1\)/i)).toBeInTheDocument();
    expect(screen.getByText(management.invitations[0].walletAddress)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(/invite stellar wallet address/i), {
      target: { value: MEMBER_WALLET },
    });
    fireEvent.change(screen.getByLabelText("Role", { selector: "select#invite-role" }), {
      target: { value: "ADMIN" },
    });
    fireEvent.click(screen.getByRole("button", { name: /^invite$/i }));

    await waitFor(() => {
      expect(api.cooperatives.inviteMember).toHaveBeenCalledWith(
        "admin-token",
        "coop-pilot-a",
        {
          walletAddress: MEMBER_WALLET,
          role: "ADMIN",
        },
      );
    });

    fireEvent.change(screen.getByLabelText(`Role for ${ADMIN_WALLET}`), {
      target: { value: "MEMBER" },
    });
    await waitFor(() => {
      expect(api.cooperatives.updateMemberRole).toHaveBeenCalledWith(
        "admin-token",
        "coop-pilot-a",
        ADMIN_WALLET,
        "MEMBER",
      );
    });
  });

  it("allows the invited wallet to accept a pending cooperative invitation", async () => {
    const invitation = {
      id: 12,
      cooperativeId: "coop-pilot-a",
      walletAddress: MEMBER_WALLET,
      role: "MEMBER",
      status: "PENDING",
      invitedBy: ADMIN_WALLET,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      cooperative: { name: "Northern Farmers" },
    };
    mockAuthenticated = true;
    (api.cooperatives.listMyInvitations as jest.Mock).mockResolvedValue({ items: [invitation] });
    (api.cooperatives.acceptInvitation as jest.Mock).mockResolvedValue({
      ...invitation,
      status: "ACCEPTED",
    });

    render(<CooperativePage />);

    expect(await screen.findByText(/invitations for this wallet \(1\)/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Accept invitation" }));

    await waitFor(() => {
      expect(api.cooperatives.acceptInvitation).toHaveBeenCalledWith(
        "admin-token",
        "coop-pilot-a",
        12,
      );
    });
    expect(await screen.findByRole("status")).toHaveTextContent(
      "Invitation accepted. You joined Northern Farmers.",
    );
  });
});
