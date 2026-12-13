cmake_minimum_required(VERSION 3.24)
project(faibots_voice LANGUAGES C CXX)

# The runtime must run on an ordinary x64 PC without a redistributable, OpenMP,
# dynamic backends or instruction sets inherited from the machine building it.
set(CMAKE_MSVC_RUNTIME_LIBRARY MultiThreaded)
add_compile_options(/MP4)
foreach(option IN ITEMS BUILD_SHARED_LIBS WHISPER_BUILD_IS_DEV WHISPER_BUILD_TESTS
        WHISPER_BUILD_EXAMPLES WHISPER_BUILD_SERVER WHISPER_CURL GGML_BACKEND_DL
        GGML_NATIVE GGML_SSE42 GGML_AVX GGML_AVX2 GGML_BMI2 GGML_AVX512
        GGML_OPENMP GGML_CCACHE GGML_LLAMAFILE)
    set(${option} OFF CACHE BOOL "" FORCE)
endforeach()

option(FAIBOTS_AVX2 "Build a separate accelerated helper for capable CPUs" OFF)
if(FAIBOTS_AVX2)
    set(GGML_AVX2 ON CACHE BOOL "" FORCE)
    set(GGML_BMI2 ON CACHE BOOL "" FORCE)
endif()

include(FetchContent)
# Official whisper.cpp v1.9.6, including the matching ggml sources.
FetchContent_Declare(upstream
    URL https://codeload.github.com/ggml-org/whisper.cpp/tar.gz/96ec4d9823e9d0211944172da35f9f29134af990
    URL_HASH SHA256=4d46e659151f31535b3947e322a58b0c604d3cbe93dfb284294e989a19d25ad7
    DOWNLOAD_EXTRACT_TIMESTAMP TRUE
    TLS_VERIFY TRUE
    TIMEOUT 120)
FetchContent_MakeAvailable(upstream)

add_executable(faibots-whisper main.cpp)
if(FAIBOTS_AVX2)
    set_target_properties(faibots-whisper PROPERTIES OUTPUT_NAME faibots-whisper-avx2)
endif()
target_compile_features(faibots-whisper PRIVATE cxx_std_17)
target_include_directories(faibots-whisper SYSTEM PRIVATE "${upstream_SOURCE_DIR}/examples")
target_compile_options(faibots-whisper PRIVATE /utf-8 /W4)
target_link_libraries(faibots-whisper PRIVATE whisper)
install(TARGETS faibots-whisper RUNTIME DESTINATION . COMPONENT voice)

install(FILES LICENSE-whisper.txt DESTINATION . COMPONENT voice)
