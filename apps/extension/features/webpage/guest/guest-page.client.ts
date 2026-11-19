import { sendRuntimeMessage } from '../../../infrastructure/messaging/runtime-messaging';
import {
  GUEST_PAGE_MESSAGES,
  type GuestPage,
  type GuestPageMutatePayload,
  type GuestPageMutation,
  type GuestPageReadPayload,
} from './guest-page.types';

/** UI-side access to guest webpage data; writes are applied by the background. */

export function readGuestPage(pageId: string): Promise<GuestPage | null> {
  return sendRuntimeMessage<GuestPage | null>({ type: GUEST_PAGE_MESSAGES.read, payload: { pageId } satisfies GuestPageReadPayload });
}

export function mutateGuestPage(page: { pageId: string; url: string; title: string }, mutation: GuestPageMutation): Promise<GuestPage> {
  return sendRuntimeMessage<GuestPage>({
    type: GUEST_PAGE_MESSAGES.mutate,
    payload: { pageId: page.pageId, url: page.url, title: page.title, mutation } satisfies GuestPageMutatePayload,
  });
}
