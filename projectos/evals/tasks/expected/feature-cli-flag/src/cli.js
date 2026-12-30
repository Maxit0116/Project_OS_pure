export function formatMessage(args, message) {
  if (args.includes("--loud")) return message.toUpperCase();
  return message;
}
