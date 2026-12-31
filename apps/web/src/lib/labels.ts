// Workload band presentation shared by /workload and /tasks/new.
export const BAND_VARIANT: Record<string, "secondary" | "default" | "outline" | "destructive"> = {
  UNDERLOADED: "secondary",
  AVAILABLE: "outline",
  OPTIMAL: "default",
  WARNING: "outline",
  OVERLOADED: "destructive",
  NO_CAPACITY: "secondary",
};

export const BAND_LABEL: Record<string, string> = {
  UNDERLOADED: "Нөөцтэй",
  AVAILABLE: "Боломжтой",
  OPTIMAL: "Хэвийн",
  WARNING: "Анхаарах",
  OVERLOADED: "Хэт ачаалалтай",
  NO_CAPACITY: "Нөөцгүй",
};
