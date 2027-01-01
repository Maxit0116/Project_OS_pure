export type Listener<T> = (event: T) => void;

export type Subscription = {
  unsubscribe(): void;
};
