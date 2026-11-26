# HKC StreamConnect - Third-Party Notices

Release: 0.1.0-beta.2

Copyright (c) 2026 Justin Barth applies to the
proprietary HKC StreamConnect components.

Third-party components remain subject to their
respective copyright notices and license terms.
The proprietary license does not override rights
granted under applicable third-party licenses.

## Backend production dependencies

| Component | Version | License |
| --- | --- | --- |
| ws | 8.23.0 | MIT |
| zod | 4.6.7 | MIT |

The following license texts are reproduced from
the installed packages matching the release lockfile.

The backend archive does not bundle node_modules.
Production dependencies are installed separately
during backend deployment.

## ws 8.23.0

License: MIT

~~~text
Copyright (c) 2011 Einar Otto Stangvik <einaros@gmail.com>
Copyright (c) 2013 Arnout Kazemier and contributors
Copyright (c) 2016 Luigi Pinca and contributors

Permission is hereby granted, free of charge, to any person obtaining a copy of
this software and associated documentation files (the "Software"), to deal in
the Software without restriction, including without limitation the rights to
use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of
the Software, and to permit persons to whom the Software is furnished to do so,
subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS
FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR
COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER
IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN
CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.
~~~

## zod 4.6.7

License: MIT

~~~text
MIT License

Copyright (c) 2025 Colin McDonnell

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
~~~

## Development and build dependencies

The development environment uses TypeScript and
its platform-specific compiler packages under
Apache-2.0, and @types/node, @types/ws and
undici-types under MIT, according to the local
package inventory.

These development packages are not bundled as
separate packages in the release archives.

## External infrastructure

Node.js, npm, Caddy and PM2 are external
infrastructure components. Their respective original
license terms remain applicable.

This document does not replace the license notices
provided with those components.

## Game and client references

The client is compiled against assemblies supplied
by the supported game installation and its runtime.

Separate copies of these assemblies are not included
in the client release archive.

The compiled client references 12 external assemblies.
All 12 match the recorded build reference inventory.

The assembly metadata contains no manifest resources.

These findings do not establish the absence of
third-party code incorporated into the compiled client.

Rights in the game, Unity, Newtonsoft.Json, InControl
and other referenced components remain with their
respective rights holders.

## External services

Twitch services and APIs are subject to separate
terms and developer agreements.

This document does not establish Twitch authorization
for commercial distribution or monetization.

## Review status

This release is an internal technical beta.

The production npm license texts have been verified
against local package evidence.

Game modding terms, embedded third-party code,
external infrastructure licensing, privacy obligations
and commercial Twitch integration remain subject
to separate review where applicable.

Commercial distribution is not authorized by this
document.
