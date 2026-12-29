/** Date → the value of an `<input type="datetime-local">`, in the browser's own time zone. */
export function toDatetimeLocal(d: Date): string {
  return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}

/** The value of a datetime-local input (read as the browser's local time) → ISO string in UTC. */
export function datetimeLocalToISO(s: string): string {
  return new Date(s).toISOString();
}
