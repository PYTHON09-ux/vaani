// Replaces req[source] with the parsed (typed, stripped) value, or forwards a ZodError.
export const validate = (schema, source = 'body') => (req, res, next) => {
  const result = schema.safeParse(req[source]);
  if (!result.success) return next(result.error);
  req[source] = result.data;
  next();
};
