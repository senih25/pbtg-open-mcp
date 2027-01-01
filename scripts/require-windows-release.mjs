if (process.platform !== 'win32') {
  console.error('Release qualification is suspended on non-Windows hosts during the Windows-first cycle.');
  process.exitCode = 1;
}
