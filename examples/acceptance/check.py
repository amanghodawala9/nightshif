"""A protected acceptance check for the example job."""

from duration import duration

assert duration(0) == "0s"
assert duration(65) == "1m 5s"
assert duration(3600) == "1h"
assert duration(3661) == "1h 1m 1s"
assert duration(7207) == "2h 7s"
print("5 duration examples passed")
