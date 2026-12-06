// Something that happened that concerns the signed-in person (the notifications table): a new
// bill to collect, a discount to approve, a lab request, a patient admitted, and so on.
export interface AppNotification {
  id: number;
  kind: string;
  title: string;
  body?: string;
  link?: string; // the page in the app it is about
  createdAt: string;
  readAt?: string | null;
}
