/* eslint-disable @typescript-eslint/no-explicit-any */
export function sign(text: string, secret: string, at?: number): Promise<string>;
export function pretendStripe(options?: { payUrl?: string }): {
  state: { prices: any[]; customers: any[]; subscriptions: any[]; sessions: any[]; calls: string[]; down: boolean; cardFails: boolean };
  handle(request: Request): Promise<Response>;
  pay(sessionId: string, over?: object): any;
  change(customer?: string): any; payInApp(subscriptionId: string): any;
  event(type: string, object: object): string;
};
