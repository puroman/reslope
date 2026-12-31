// Only the official release opts in. Independent builds keep their embedded bundle.
module.exports = ({ config }) => {
  const runtimeVersion = { policy: "fingerprint" };
  if (process.env.RESLOPE_TESTFLIGHT !== "1") return { ...config, runtimeVersion, updates: { enabled: false } };
  const projectId = "af2a925f-35a8-45c3-9363-35228424442a";
  return {
    ...config,
    owner: "puroman",
    extra: { ...config.extra, eas: { ...config.extra?.eas, projectId } },
    platforms: ["ios"],
    runtimeVersion,
    updates: {
      enabled: true,
      url: `https://u.expo.dev/${projectId}`,
      requestHeaders: { "expo-channel-name": "testflight" },
      checkAutomatically: "ON_LOAD",
      fallbackToCacheTimeout: 0,
    },
  };
};
