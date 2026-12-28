import { can, type ReminderChannel, type WorkspaceRole } from "@autoposter/core";

export interface NotificationPreferenceFlags {
  emailOnPublishFailed: boolean;
  emailOnReconnect: boolean;
  emailOnApproval: boolean;
  emailOnInvite: boolean;
  emailOnProfileReminder: boolean;
}

export type NotificationPreferenceInput = Partial<NotificationPreferenceFlags> | null | undefined;

export const DEFAULT_NOTIFICATION_PREFERENCES: NotificationPreferenceFlags = {
  emailOnPublishFailed: true,
  emailOnReconnect: true,
  emailOnApproval: true,
  emailOnInvite: true,
  emailOnProfileReminder: true,
};

export interface UserContact {
  id: string;
  name: string;
  email: string;
  notificationPreference?: NotificationPreferenceInput;
}

export interface WorkspaceMemberWithUser {
  userId: string;
  role: WorkspaceRole;
  user: UserContact;
}

export interface ResolvedNotificationRecipient {
  userId: string;
  name: string;
  email: string;
  inApp: boolean;
  sendEmail: boolean;
}

export function resolvePreferenceFlags(
  preference: NotificationPreferenceInput,
): NotificationPreferenceFlags {
  return {
    emailOnPublishFailed:
      preference?.emailOnPublishFailed ?? DEFAULT_NOTIFICATION_PREFERENCES.emailOnPublishFailed,
    emailOnReconnect:
      preference?.emailOnReconnect ?? DEFAULT_NOTIFICATION_PREFERENCES.emailOnReconnect,
    emailOnApproval: preference?.emailOnApproval ?? DEFAULT_NOTIFICATION_PREFERENCES.emailOnApproval,
    emailOnInvite: preference?.emailOnInvite ?? DEFAULT_NOTIFICATION_PREFERENCES.emailOnInvite,
    emailOnProfileReminder:
      preference?.emailOnProfileReminder ??
      DEFAULT_NOTIFICATION_PREFERENCES.emailOnProfileReminder,
  };
}

/** Reviewer eligible adalah peran yang boleh memutuskan approval menurut matriks izin. */
export function isEligibleReviewer(role: WorkspaceRole): boolean {
  return can(role, "approval.approve") && can(role, "approval.reject");
}

export function selectOwnerAdminMembers(
  members: readonly WorkspaceMemberWithUser[],
): WorkspaceMemberWithUser[] {
  const seen = new Set<string>();
  const result: WorkspaceMemberWithUser[] = [];
  for (const member of members) {
    if (can(member.role, "workspace.settings.update") && !seen.has(member.userId)) {
      seen.add(member.userId);
      result.push(member);
    }
  }
  return result;
}

export function selectEligibleReviewers(
  members: readonly WorkspaceMemberWithUser[],
  submitterId: string,
): WorkspaceMemberWithUser[] {
  const seen = new Set<string>();
  const result: WorkspaceMemberWithUser[] = [];
  for (const member of members) {
    if (
      member.userId !== submitterId &&
      isEligibleReviewer(member.role) &&
      !seen.has(member.userId)
    ) {
      seen.add(member.userId);
      result.push(member);
    }
  }
  return result;
}

function toRecipient(
  user: UserContact,
  options: { inApp: boolean; emailAllowed: boolean },
): ResolvedNotificationRecipient {
  return {
    userId: user.id,
    name: user.name,
    email: user.email,
    inApp: options.inApp,
    sendEmail: options.emailAllowed && user.email.trim().length > 0,
  };
}

function contactFromMember(member: WorkspaceMemberWithUser): UserContact {
  return { ...member.user, id: member.userId };
}

export type ResolveRecipientsInput =
  | {
      type: "PUBLISH_FAILED";
      members: readonly WorkspaceMemberWithUser[];
      author: UserContact | null;
    }
  | { type: "PUBLISH_SUCCESS"; author: UserContact | null }
  | { type: "NEEDS_RECONNECT"; members: readonly WorkspaceMemberWithUser[] }
  | {
      type: "APPROVAL_REQUESTED";
      members: readonly WorkspaceMemberWithUser[];
      submitterId: string;
    }
  | { type: "APPROVAL_DECIDED"; submitter: UserContact | null }
  | { type: "PROFILE_REMINDER"; author: UserContact | null; channel: ReminderChannel };

/**
 * Aturan penerima murni per tipe event. Keputusan email memakai preferensi user
 * (default aktif bila baris preferensi belum ada) dan selalu menghormati channel.
 */
export function resolveNotificationRecipients(
  input: ResolveRecipientsInput,
): ResolvedNotificationRecipient[] {
  switch (input.type) {
    case "PUBLISH_FAILED": {
      const recipients = new Map<string, ResolvedNotificationRecipient>();
      if (input.author) {
        const pref = resolvePreferenceFlags(input.author.notificationPreference);
        recipients.set(
          input.author.id,
          toRecipient(input.author, { inApp: true, emailAllowed: pref.emailOnPublishFailed }),
        );
      }
      for (const member of selectOwnerAdminMembers(input.members)) {
        if (recipients.has(member.userId)) continue;
        const user = contactFromMember(member);
        const pref = resolvePreferenceFlags(user.notificationPreference);
        recipients.set(
          member.userId,
          toRecipient(user, { inApp: true, emailAllowed: pref.emailOnPublishFailed }),
        );
      }
      return [...recipients.values()];
    }
    case "PUBLISH_SUCCESS": {
      if (!input.author) return [];
      return [toRecipient(input.author, { inApp: true, emailAllowed: false })];
    }
    case "NEEDS_RECONNECT": {
      return selectOwnerAdminMembers(input.members).map((member) => {
        const user = contactFromMember(member);
        const pref = resolvePreferenceFlags(user.notificationPreference);
        return toRecipient(user, { inApp: true, emailAllowed: pref.emailOnReconnect });
      });
    }
    case "APPROVAL_REQUESTED": {
      return selectEligibleReviewers(input.members, input.submitterId).map((member) => {
        const user = contactFromMember(member);
        const pref = resolvePreferenceFlags(user.notificationPreference);
        return toRecipient(user, { inApp: true, emailAllowed: pref.emailOnApproval });
      });
    }
    case "APPROVAL_DECIDED": {
      if (!input.submitter) return [];
      const pref = resolvePreferenceFlags(input.submitter.notificationPreference);
      return [toRecipient(input.submitter, { inApp: true, emailAllowed: pref.emailOnApproval })];
    }
    case "PROFILE_REMINDER": {
      if (!input.author) return [];
      const pref = resolvePreferenceFlags(input.author.notificationPreference);
      const inApp = input.channel === "IN_APP" || input.channel === "BOTH";
      const email =
        (input.channel === "EMAIL" || input.channel === "BOTH") && pref.emailOnProfileReminder;
      if (!inApp && !email) return [];
      return [toRecipient(input.author, { inApp, emailAllowed: email })];
    }
  }
}

export interface ResolvedInviteRecipient {
  email: string;
  emailEnabled: boolean;
}

/** Undangan dikirim langsung ke alamat undangan; preferensi emailOnInvite dihormati bila akun ada. */
export function resolveInviteRecipient(input: {
  email: string;
  preference?: NotificationPreferenceInput;
}): ResolvedInviteRecipient {
  const pref = resolvePreferenceFlags(input.preference);
  return { email: input.email.trim(), emailEnabled: pref.emailOnInvite };
}
