import { request } from "./client";

export interface PilotRegisterRequest {
  name: string;
  adminWallet: string;
  contactEmail: string;
  region: string;
  description?: string;
  estimatedMembers?: number;
}

export interface PilotRegisterResponse {
  id: string;
  name: string;
  adminWallet: string;
  contactEmail: string;
  region: string;
  description?: string;
  estimatedMembers?: number;
  trialPeriod: boolean;
  isTrialPeriod: boolean;
  trialDays: number;
  trialEndsAt: string;
  status: string;
  createdAt: string;
}

export interface CooperativeSummary {
  id: string;
  name: string;
  region: string;
}

export interface CooperativeMember {
  id: number;
  cooperativeId: string;
  walletAddress: string;
  role: "MEMBER" | "ADMIN";
  createdAt: string;
  updatedAt: string;
}

export interface CooperativeInvitation {
  id: number;
  cooperativeId: string;
  walletAddress: string;
  role: "MEMBER" | "ADMIN";
  status: "PENDING" | "ACCEPTED" | "REVOKED";
  invitedBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface CooperativeManagement {
  id: string;
  name: string;
  members: CooperativeMember[];
  invitations: CooperativeInvitation[];
}

export interface MyCooperativeInvitation extends CooperativeInvitation {
  cooperative: { name: string };
}

export const cooperativesApi = {
  pilotRegister: (data: PilotRegisterRequest) =>
    request<PilotRegisterResponse>("/cooperatives/pilot-register", {
      method: "POST",
      skipAuth: true,
      body: JSON.stringify(data),
    }),
  listManaged: (token: string) =>
    request<{ items: CooperativeSummary[] }>("/cooperatives/mine", { token }),
  listMyInvitations: (token: string) =>
    request<{ items: MyCooperativeInvitation[] }>("/cooperatives/invitations/mine", { token }),
  getManagement: (token: string, cooperativeId: string) =>
    request<CooperativeManagement>(`/cooperatives/${encodeURIComponent(cooperativeId)}/management`, { token }),
  inviteMember: (
    token: string,
    cooperativeId: string,
    data: { walletAddress: string; role: "MEMBER" | "ADMIN" },
  ) =>
    request<CooperativeInvitation>(`/cooperatives/${encodeURIComponent(cooperativeId)}/invitations`, {
      token,
      method: "POST",
      body: JSON.stringify(data),
    }),
  acceptInvitation: (token: string, cooperativeId: string, invitationId: number) =>
    request<CooperativeInvitation>(
      `/cooperatives/${encodeURIComponent(cooperativeId)}/invitations/${invitationId}/accept`,
      { token, method: "POST" },
    ),
  updateMemberRole: (
    token: string,
    cooperativeId: string,
    walletAddress: string,
    role: "MEMBER" | "ADMIN",
  ) =>
    request<CooperativeMember>(
      `/cooperatives/${encodeURIComponent(cooperativeId)}/members/${encodeURIComponent(walletAddress)}`,
      { token, method: "PATCH", body: JSON.stringify({ role }) },
    ),
};
