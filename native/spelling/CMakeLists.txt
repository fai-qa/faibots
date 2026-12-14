cmake_minimum_required(VERSION 3.24)
project(faibots_spelling LANGUAGES CXX)

set(CMAKE_MSVC_RUNTIME_LIBRARY MultiThreaded)
set(BUILD_SHARED_LIBS OFF)
add_compile_options(/MP4 /utf-8)
include(FetchContent)
# The build script pins and verifies the archive, which ships as source too.
FetchContent_Declare(engine
    URL "${HUNSPELL_ARCHIVE}"
    URL_HASH SHA256=58eb4c2933c2c4c20952c3022fcbf99c0f1d95eaaeda35ad32ac1706b34194d6
    DOWNLOAD_EXTRACT_TIMESTAMP TRUE)
FetchContent_MakeAvailable(engine)

add_executable(faibots-spelling main.cpp)
target_compile_features(faibots-spelling PRIVATE cxx_std_17)
target_link_libraries(faibots-spelling PRIVATE hunspell)
install(TARGETS faibots-spelling RUNTIME DESTINATION . COMPONENT spelling)
install(FILES "${engine_SOURCE_DIR}/COPYING.MPL" "${engine_SOURCE_DIR}/license.hunspell"
    "${engine_SOURCE_DIR}/license.myspell" NOTICE.txt DESTINATION . COMPONENT spelling)
