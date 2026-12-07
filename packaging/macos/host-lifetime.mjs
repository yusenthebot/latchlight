// A force-quit GUI cannot send its normal termination notification.
const owner = Number(process.env.LATCHLIGHT_APP_PARENT);
function checkOwner() {
  if (process.ppid !== owner) process.exit(0);
}
checkOwner();
setInterval(checkOwner, 500).unref();
